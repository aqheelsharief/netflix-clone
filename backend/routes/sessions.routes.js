import express from "express";
import protect from "../middleware/auth.middleware.js";
import {
  listSessions,
  listActivity,
  deleteSession,
  revokeOthers,
} from "../controllers/sessions.controller.js";

const router = express.Router();

router.use(protect);

router.get("/", listSessions);
router.get("/activity", listActivity);
router.post("/revoke-others", revokeOthers);
router.delete("/:id", deleteSession);

export default router;
