import { isAdminRole } from "../config/permissions.js";
import {
  publicPlan, publicSubscription, publicEntitlement, publicPayment, publicReceipt,
} from "../services/billing/serializers.js";

/*
| Thin HTTP layer for /api/billing/*. userId always comes from req.user (never the body or query), and
| input comes from req.validated (already checked by the strict schemas).
| Everything returned goes through the allow-list serializers, so a service that returns too much cannot leak.
*/
export const createBillingController = ({ billing, getStreams }) => {
  const userId = (req) => req.user._id;

  const me = async (req, res) => {
    const r = await billing.getMySubscription({ userId: userId(req) });
    res.json({
      success: true,
      subscription: publicSubscription(r.subscription),
      plan: publicPlan(r.plan),
      pendingPlan: publicPlan(r.pendingPlan),
      entitlement: publicEntitlement(r.entitlement),
    });
  };

  const subscribe = async (req, res) => {
    const r = await billing.subscribe({ userId: userId(req), planCode: req.validated.body.planCode });
    res.status(201).json({ success: true, subscription: publicSubscription(r.subscription), checkout: r.checkout });
  };

  // "active" only when the gateway says the money was captured. Anything else (authorized, failed...) is
  // "processing": the webhook or reconciliation settles it and the frontend keeps polling /me.
  const verify = async (req, res) => {
    const { kind, ...fields } = req.validated.body;
    const r = await billing.verifyCheckout({ userId: userId(req), kind, fields });
    const mine = await billing.getMySubscription({ userId: userId(req) });
    res.json({
      success: true,
      status: r.paymentStatus === "captured" ? "active" : "processing",
      subscription: publicSubscription(mine.subscription ?? r.subscription),
      entitlement: publicEntitlement(mine.entitlement),
    });
  };

  const cancel = async (req, res) => {
    const r = await billing.cancel({ userId: userId(req) });
    res.json({ success: true, subscription: publicSubscription(r.subscription) });
  };

  const undoCancel = async (req, res) => {
    const r = await billing.undoCancel({ userId: userId(req) });
    res.json({ success: true, subscription: publicSubscription(r.subscription) });
  };

  const upgradeQuote = async (req, res) => {
    const q = await billing.quoteUpgrade({ userId: userId(req), toPlanCode: req.validated.query.toPlanCode });
    res.json({ success: true, ...q });
  };

  const upgrade = async (req, res) => {
    const r = await billing.upgrade({ userId: userId(req), toPlanCode: req.validated.body.toPlanCode });
    res.status(201).json({ success: true, checkout: r.checkout, paymentId: r.paymentId, amountPaise: r.amountPaise, toPlanCode: r.toPlanCode });
  };

  const downgrade = async (req, res) => {
    const r = await billing.downgrade({ userId: userId(req), toPlanCode: req.validated.body.toPlanCode });
    res.json({ success: true, subscription: publicSubscription(r.subscription) });
  };

  const cancelDowngrade = async (req, res) => {
    const r = await billing.cancelScheduledDowngrade({ userId: userId(req) });
    res.json({ success: true, subscription: publicSubscription(r.subscription) });
  };

  const payments = async (req, res) => {
    const { page, limit } = req.validated.query;
    const r = await billing.listMyPayments({ userId: userId(req), page, limit });
    res.json({
      success: true,
      payments: r.items.map(publicPayment),
      page: r.page,
      limit: r.limit,
      total: r.total,
      hasMore: r.page * r.limit < r.total,
    });
  };

  const receipt = async (req, res) => {
    const r = await billing.getReceipt({ userId: userId(req), paymentId: req.validated.params.paymentId });
    res.json({ success: true, receipt: publicReceipt(r) });
  };

  const streams = async (req, res) => {
    const r = await getStreams({ userId: userId(req), sessionId: req.session?.sid ?? null, isAdmin: isAdminRole(req.user.role) });
    // Rebuilt field by field: nothing but these five fields per stream can leave the server.
    res.json({
      success: true,
      maxStreams: r.maxStreams,
      streams: r.streams.map((x) => ({
        profileName: x.profileName,
        deviceLabel: x.deviceLabel,
        contentTitle: x.contentTitle,
        lastSeenAt: x.lastSeenAt,
        isThisDevice: Boolean(x.isThisDevice),
      })),
    });
  };

  return { streams, me, subscribe, verify, cancel, undoCancel, upgradeQuote, upgrade, downgrade, cancelDowngrade, payments, receipt };
};
