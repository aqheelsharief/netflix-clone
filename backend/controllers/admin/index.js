// One object with every admin handler, so the router takes a single dependency and tests can swap it.
import { createMeController } from "./adminMe.controller.js";
import { createUserController } from "./adminUser.controller.js";
import { createContentController } from "./adminContent.controller.js";
import { createBillingAdminController } from "./adminBilling.controller.js";
import { createAnalyticsController } from "./adminAnalytics.controller.js";
import { createExportController } from "./adminExport.controller.js";
import { createAuditController } from "./adminAudit.controller.js";

export const createAdminControllers = () => ({
  ...createMeController(),
  ...createUserController(),
  ...createContentController(),
  ...createBillingAdminController(),
  ...createAnalyticsController(),
  ...createExportController(),
  ...createAuditController(),
});
export const adminControllers = createAdminControllers();
export const HANDLERS = Object.freeze(Object.keys(adminControllers));
