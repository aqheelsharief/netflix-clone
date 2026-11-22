import * as welcome from "./welcome.js";
import * as newLogin from "./newLogin.js";
import * as failedAttempts from "./failedAttempts.js";
import * as passwordChanged from "./passwordChanged.js";
import * as passwordReset from "./passwordReset.js";
import * as securityLinkUsed from "./securityLinkUsed.js";

// Adding a template (Task 4 billing mails, say) = one new file + one line here.
const templates = { welcome, newLogin, failedAttempts, passwordChanged, passwordReset, securityLinkUsed };

export const templateNames = Object.keys(templates);

export const renderTemplate = (name, data = {}) => {
  const template = templates[name];
  if (!template) throw new Error(`Unknown email template: ${name}`);
  return template.render(data);
};
