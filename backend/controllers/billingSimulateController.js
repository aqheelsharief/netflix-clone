import { publicSubscription, publicEntitlement } from "../services/billing/serializers.js";

// Thin handlers for /api/billing/simulate/*: caller's own id from req.user, input from req.validated, one service call.
export const createSimulateController = ({ sim }) => {
  const mine = (r) => ({ success: true, subscription: publicSubscription(r.subscription), entitlement: publicEntitlement(r.entitlement) });
  return {
    pay: async (req, res) => {
      const r = await sim.pay({ userId: req.user._id, ...req.validated.body });
      res.json({ success: true, ...r });
    },
    renewal: async (req, res) => res.json(mine(await sim.renewal({ userId: req.user._id, outcome: req.validated.body.outcome }))),
    cancel: async (req, res) => res.json(mine(await sim.cancel({ userId: req.user._id }))),
    halt: async (req, res) => res.json(mine(await sim.halt({ userId: req.user._id }))),
    advance: async (req, res) => res.json(mine(await sim.advance({ userId: req.user._id, days: req.validated.body.days }))),
  };
};
