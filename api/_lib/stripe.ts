import type { VercelRequest, VercelResponse } from "@vercel/node";
import Stripe from "stripe";
import {
  exec, queryOne, nowIso, logEvent,
  requireUid, userApp, respond, fail, ensureCol
} from "./core";
import { APPS } from "../../shared/apps";
import { appUrl, renderEmail, sendEmail } from "./mail";

let _stripe: Stripe | null = null;
const getStripe = () => _stripe ??= new Stripe(process.env.STRIPE_SECRET_KEY ?? "", { apiVersion: "2026-06-24.dahlia" as Stripe.LatestApiVersion });

/**
 * Free days granted once per user on their first subscription.
 * Changing this also means changing the copy in the app (PaywallScreen, ShopScreen,
 * PathScreen, PaymentSuccess) and in the separate landing site under `landing/`.
 */
export const TRIAL_DAYS = 3;

export function validPrice(price: Pick<Stripe.Price, "active" | "currency" | "unit_amount" | "recurring" | "billing_scheme">, plan: string): boolean {
  return price.active && price.currency === "eur" && price.billing_scheme === "per_unit"
    && price.unit_amount === (plan === "yearly" ? 2000 : 300)
    && price.recurring?.interval === (plan === "yearly" ? "year" : "month")
    && price.recurring.interval_count === 1 && price.recurring.usage_type === "licensed";
}
export async function inspectBillingPrice(plan: "monthly" | "yearly") {
  const id = plan === "yearly" ? process.env.STRIPE_PRICE_ID_YEARLY : process.env.STRIPE_PRICE_ID;
  if (!id || !process.env.STRIPE_SECRET_KEY) return { plan, verified: false, error: "not_configured" };
  try {
    const price = await getStripe().prices.retrieve(id);
    return { plan, verified: validPrice(price, plan), amount: price.unit_amount, currency: price.currency, interval: price.recurring?.interval };
  } catch { return { plan, verified: false, error: "unreachable_or_unauthorized" }; }
}
function subscriptionPriceText(sub: Stripe.Subscription): string {
  const price = sub.items.data[0]?.price;
  if (!price || price.unit_amount === null) return "згідно з умовами оформленої підписки";
  const amount = new Intl.NumberFormat("uk-UA", { style: "currency", currency: price.currency }).format(price.unit_amount / 100);
  return `${amount} / ${price.recurring?.interval === "year" ? "рік" : "місяць"}`;
}

/** Free Plus days the referrer earns when an invited learner actually pays. */
export const REFERRAL_BONUS_DAYS = 14;

export async function cancelBillingForDeletedUser(uid: string): Promise<void> {
  await ensureCol("users", "stripe_sub_id", "TEXT");
  const row = await queryOne("SELECT stripe_sub_id FROM users WHERE id = ? LIMIT 1", [uid]);
  const subscriptionId = String(row?.stripe_sub_id ?? "").trim();
  if (!subscriptionId) return;

  // Account deletion must not leave a chargeable Stripe subscription behind.
  // Fail the deletion if Stripe cannot confirm cancellation so the learner can
  // retry instead of losing access to the account while still being billed.
  await getStripe().subscriptions.cancel(subscriptionId);
}

export async function handleBillingCheckout(req: VercelRequest, res: VercelResponse, body: any): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  if (body?.acceptTerms !== true) return fail(res, "Підтвердьте умови підписки", 422);
  if (!APPS[await userApp(uid)].web) return fail(res, "Підписку можна оформити лише в застосунку", 422);
  const planType = body?.planType === "yearly" ? "yearly" : "monthly";
  const priceId = planType === "yearly" ? process.env.STRIPE_PRICE_ID_YEARLY : process.env.STRIPE_PRICE_ID;
  if (!priceId) return fail(res, `Stripe price ID for ${planType} not configured`, 503);
  const price = await getStripe().prices.retrieve(priceId);
  if (!validPrice(price, planType)) return fail(res, "Тариф оплати не відповідає заявленій ціні. Зверніться до підтримки.", 503);
  
  await ensureCol("users", "sub_expires_at", "TEXT");
  await ensureCol("users", "stripe_customer_id", "TEXT");
  await ensureCol("users", "stripe_sub_id", "TEXT");
  await ensureCol("users", "trial_used", "INTEGER NOT NULL DEFAULT 0");
  
  const row = await queryOne(
    "SELECT email, stripe_customer_id, sub_status, stripe_sub_id, trial_used FROM users WHERE id = ? LIMIT 1",
    [uid]
  );
  if (!row) return fail(res, "User not found", 404);
  
  const base = appUrl();
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "subscription",
    client_reference_id: uid,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${base}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url:  `${base}/payment/cancel`,
    allow_promotion_codes: true,
    metadata: { app_user_id: uid },
  };
  
  const cusId = String(row.stripe_customer_id ?? "");
  const hasActiveSub = String(row.stripe_sub_id ?? "") !== "";
  const hasUsedTrial = Boolean(row.trial_used) || Boolean(cusId);

  if (hasActiveSub && cusId) {
    // Never create a second subscription for the same account. Existing
    // subscribers should manage/cancel/resume through Stripe's portal.
    const portal = await getStripe().billingPortal.sessions.create({
      customer: cusId,
      return_url: `${base}/app/shop`,
    });
    return respond(res, { url: portal.url, existingSubscription: true });
  }
  
  if (cusId) {
    (params as Record<string, unknown>).customer = cusId;
    // Даємо тріал тільки якщо у юзера ще ніколи не було підписки
    if (!hasActiveSub && !hasUsedTrial) {
      params.subscription_data = { trial_period_days: TRIAL_DAYS };
    }
  } else {
    params.customer_email = String(row.email);
    if (!hasUsedTrial) params.subscription_data = { trial_period_days: TRIAL_DAYS };
  }
  
  const session = await getStripe().checkout.sessions.create(params);
  respond(res, { url: session.url, sessionId: session.id, value: price.unit_amount! / 100, currency: price.currency.toUpperCase() });
}

/** Browser conversion signals come from Stripe, never from a success URL alone. */
export async function handleBillingConversions(req: VercelRequest, res: VercelResponse): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  const row = await queryOne("SELECT role, stripe_sub_id FROM users WHERE id = ? LIMIT 1", [uid]);
  if (row?.role !== "student") return respond(res, { events: [] });
  const sessionId = req.query.session_id;
  let subscription: Stripe.Subscription | null = null;
  if (sessionId !== undefined) {
    if (typeof sessionId !== "string" || !/^cs_[a-zA-Z0-9_]{1,240}$/.test(sessionId)) return fail(res, "Invalid checkout session", 422);
    const session = await getStripe().checkout.sessions.retrieve(sessionId, { expand: ["subscription.latest_invoice"] });
    if (session.client_reference_id !== uid) return fail(res, "Checkout session not found", 404);
    if (!session.livemode || session.status !== "complete" || session.mode !== "subscription") return respond(res, { events: [] });
    if (session.subscription && typeof session.subscription !== "string") subscription = session.subscription;
  } else if (row.stripe_sub_id) {
    subscription = await getStripe().subscriptions.retrieve(String(row.stripe_sub_id), { expand: ["latest_invoice"] });
  }
  if (!subscription?.livemode) return respond(res, { events: [] });
  const events: { id: string; name: string; params: Record<string, unknown> }[] = [];
  // A trial is a distinct conversion, never a €3 purchase with no money collected.
  if (subscription.status === "trialing") {
    events.push({ id: `trial:${subscription.id}`, name: "StartTrial", params: { value: 0, currency: "EUR", content_name: "SlovakGO Plus" } });
  }
  const invoice = subscription.latest_invoice;
  // Also reconcile the latest payment when a learner returns after their trial.
  // Invoice IDs keep page refreshes, checkout returns and repeated visits deduplicated.
  const paidAt = invoice && typeof invoice !== "string" ? invoice.status_transitions?.paid_at : null;
  const recentPayment = paidAt && paidAt * 1000 > Date.now() - 24 * 60 * 60 * 1000;
  if (invoice && typeof invoice !== "string" && invoice.status === "paid" && invoice.amount_paid > 0 && invoice.livemode && recentPayment) {
    events.push({ id: `purchase:${invoice.id}`, name: "Purchase", params: { value: invoice.amount_paid / 100, currency: invoice.currency.toUpperCase(), content_name: "SlovakGO Plus", num_items: 1 } });
  }
  respond(res, { events });
}

export async function handleBillingPortal(req: VercelRequest, res: VercelResponse): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  const row = await queryOne("SELECT stripe_customer_id FROM users WHERE id = ? LIMIT 1", [uid]);
  const cusId = String(row?.stripe_customer_id ?? "");
  if (!cusId) return fail(res, "Billing account not found", 404);
  
  const session = await getStripe().billingPortal.sessions.create({ customer: cusId, return_url: `${appUrl()}/app/shop` });
  respond(res, { url: session.url });
}

export async function handleBillingWebhook(req: VercelRequest, res: VercelResponse, rawBody: Buffer): Promise<void> {
  const secret = (process.env.STRIPE_WEBHOOK_SECRET ?? "").trim();
  if (!secret) return fail(res, "Webhook secret not configured", 503);
  const sig = (req.headers["stripe-signature"] as string) ?? "";
  let event: Stripe.Event;
  
  try {
    event = getStripe().webhooks.constructEvent(rawBody, sig, secret);
  } catch (err) {
    console.error("[webhook] Invalid signature:", err);
    return fail(res, "Invalid signature", 400);
  }

  await ensureCol("users", "trial_used", "INTEGER NOT NULL DEFAULT 0");


  function getSafeExpiresAt(periodEnd: unknown): string {
    if (typeof periodEnd === "number" && !isNaN(periodEnd)) return new Date(periodEnd * 1000).toISOString();
    if (typeof periodEnd === "string" && !isNaN(Number(periodEnd))) return new Date(Number(periodEnd) * 1000).toISOString();
    const d = new Date(); d.setDate(d.getDate() + 30); return d.toISOString();
  }

  if (event.type === "checkout.session.completed") {
    const s = event.data.object as Stripe.Checkout.Session;
    if (s.client_reference_id && s.subscription) {
      let expiresAt: string;
      let trialEndsAt: string | null = null;
      let subscriptionStatus = "plus";
      try {
        const sub = await getStripe().subscriptions.retrieve(String(s.subscription));
        expiresAt = getSafeExpiresAt(sub.current_period_end);
        if (sub.status === "trialing") {
          subscriptionStatus = "trial";
          trialEndsAt = sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : expiresAt;
        }
      } catch (err) {
        console.error("Failed to retrieve subscription in webhook:", err);
        throw err;
      }
      
      await exec(
        "UPDATE users SET sub_status = ?, stripe_customer_id = ?, stripe_sub_id = ?, trial_ends = ?, trial_used = 1, sub_expires_at = ?, updated_at = ? WHERE id = ?",
        [subscriptionStatus, String(s.customer ?? ""), String(s.subscription), trialEndsAt, expiresAt, nowIso(), s.client_reference_id]
      );
      await logEvent(s.client_reference_id, subscriptionStatus === "trial" ? "trial_start" : "paid", { source: "checkout" });
    }
  }

  // Stripe fires this 3 days before a trial converts. With a 3-day trial that is
  // practically immediately after signup (or it might not fire at all for short trials).
  if (event.type === "customer.subscription.trial_will_end") {
    const sub = event.data.object as Stripe.Subscription;
    const row = await queryOne(
      "SELECT email, name_text FROM users WHERE stripe_customer_id = ? LIMIT 1",
      [String(sub.customer)]
    );
    if (row) {
      const endsAt = sub.trial_end
        ? new Date(sub.trial_end * 1000).toLocaleDateString("uk-UA", { day: "numeric", month: "long" })
        : "найближчими днями";
      await sendEmail(
        String(row.email),
        "Пробний період закінчується — SlovakGO Plus",
        renderEmail({
          title: "Пробний доступ завершується",
          paragraphs: [
            `Привіт, ${String(row.name_text)}! Твій пробний доступ до SlovakGO Plus закінчується ${endsAt}.`,
            `Після цього підписка коштуватиме ${subscriptionPriceText(sub)}. Усі рівні, практика та словник залишаться відкритими.`,
            "Якщо продовжувати не плануєш — скасуй підписку в кабінеті, це займе хвилину і жодних списань не буде.",
          ],
          ctaText: "Керувати підпискою",
          ctaUrl: `${appUrl()}/app/shop`,
        })
      );
    }
  }

  if (event.type === "customer.subscription.updated") {
    const sub = event.data.object as Stripe.Subscription;
    const expiresAt = getSafeExpiresAt(sub.current_period_end);
    const status = sub.status === "trialing" ? "trial"
      : sub.status === "active" ? "plus"
        // Stripe is still retrying — keep access open instead of locking the user
        // out on the first failed charge (most of these recover).
        : sub.status === "past_due" ? "past_due"
          : sub.status === "canceled" ? "cancelled" : "expired";
    const trialEndsAt = sub.status === "trialing" && sub.trial_end
      ? new Date(sub.trial_end * 1000).toISOString()
      : null;
    await exec(
      "UPDATE users SET sub_status = ?, trial_ends = ?, trial_used = 1, sub_expires_at = ?, updated_at = ? WHERE stripe_customer_id = ?",
      [status, trialEndsAt, expiresAt, nowIso(), String(sub.customer)]
    );
  }

  if (event.type === "customer.subscription.deleted") {
    const sub = event.data.object as Stripe.Subscription;
    await exec(
      "UPDATE users SET sub_status = 'cancelled', stripe_sub_id = '', trial_ends = NULL, sub_expires_at = NULL, updated_at = ? WHERE stripe_customer_id = ?",
      [nowIso(), String(sub.customer)]
    );
    const churned = await queryOne("SELECT id FROM users WHERE stripe_customer_id = ? LIMIT 1", [String(sub.customer)]);
    if (churned) await logEvent(String(churned.id), "churn", { reason: "subscription_deleted" });
  }

  // Referral payout. Deliberately tied to a real payment rather than to signup:
  // rewarding at registration (the old behaviour) is farmable with throwaway accounts.
  if (event.type === "invoice.payment_succeeded" || event.type === "invoice.paid") {
    const inv = event.data.object as Stripe.Invoice;
    if (Number(inv.amount_paid ?? 0) > 0) {
      await ensureCol("users", "referral_rewarded", "INTEGER NOT NULL DEFAULT 0");
      await ensureCol("users", "bonus_until", "TEXT");

      const invitee = await queryOne(
        "SELECT id, name_text, referred_by, referral_rewarded FROM users WHERE stripe_customer_id = ? LIMIT 1",
        [String(inv.customer)]
      );
      const referrerId = String(invitee?.referred_by ?? "");
      if (invitee && referrerId && !Number(invitee.referral_rewarded ?? 0)) {
        const referrer = await queryOne(
          "SELECT email, name_text, bonus_until FROM users WHERE id = ? AND is_blocked = 0 LIMIT 1",
          [referrerId]
        );
        if (referrer) {
          // Extend from the current bonus end when it is still in the future, so
          // several successful invites stack instead of overwriting each other.
          const current = String(referrer.bonus_until ?? "");
          const from = current && Date.parse(current) > Date.now() ? new Date(current) : new Date();
          from.setDate(from.getDate() + REFERRAL_BONUS_DAYS);
          const until = from.toISOString().replace(/\.\d{3}Z$/, "Z");

          await exec("UPDATE users SET bonus_until = ?, updated_at = ? WHERE id = ?", [until, nowIso(), referrerId]);
          await exec("UPDATE users SET referral_rewarded = 1, updated_at = ? WHERE id = ?", [nowIso(), String(invitee.id)]);

          await sendEmail(
            String(referrer.email),
            `+${REFERRAL_BONUS_DAYS} днів Plus — дякуємо за запрошення`,
            renderEmail({
              title: `Тобі нараховано ${REFERRAL_BONUS_DAYS} днів Plus`,
              paragraphs: [
                `${String(referrer.name_text)}, друг, якого ти запросив, оформив підписку SlovakGO Plus.`,
                `Твій повний доступ подовжено до ${new Date(until).toLocaleDateString("uk-UA", { day: "numeric", month: "long", year: "numeric" })}.`,
                "Запрошуй далі — кожна оплата від запрошеного додає ще днів.",
              ],
              ctaText: "Продовжити навчання",
              ctaUrl: `${appUrl()}/app/path`,
            })
          );
        }
      }
    }
  }

  if (event.type === "invoice.payment_failed") {
    const inv = event.data.object as Stripe.Invoice;
    const row = await queryOne("SELECT email, name_text FROM users WHERE stripe_customer_id = ? LIMIT 1", [String(inv.customer)]);
    if (row) {
      await sendEmail(
        String(row.email),
        "Помилка оплати — SlovakGO Plus",
        renderEmail({
          title: "Помилка оплати підписки",
          accent: "#e93d45",
          paragraphs: [
            `Привіт, ${String(row.name_text)}! Не вдалося списати кошти за підписку SlovakGO Plus. Будь ласка, перевір або онови платіжні дані.`,
          ],
          ctaText: "Оновити дані оплати",
          ctaUrl: `${appUrl()}/app/shop`,
        })
      );
    }
  }

  respond(res, { ok: true });
}
