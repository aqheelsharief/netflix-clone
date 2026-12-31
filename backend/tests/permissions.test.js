import test from "node:test";
import assert from "node:assert/strict";
import { PERMISSIONS, can, isStaff, isAdminRole, outranks } from "../config/permissions.js";
import { ROLE_LIST } from "../config/constants.js";

const STAFF_ONLY_FOR = {
  support: ["dashboard:read", "users:read", "sessions:read", "sessions:revoke", "content:read", "plans:read", "billing:read"],
  admin: Object.keys(PERMISSIONS).filter((p) => p !== "users:role"),
  superadmin: Object.keys(PERMISSIONS),
  user: [],
};

test("every permission against every role", () => {
  for (const role of ROLE_LIST) {
    for (const permission of Object.keys(PERMISSIONS)) {
      assert.equal(can(role, permission), STAFF_ONLY_FOR[role].includes(permission), `${role} ${permission}`);
    }
  }
});

test("unknown roles and permissions get nothing", () => {
  for (const role of [undefined, "", "root", "__proto__"]) {
    assert.equal(can(role, "users:read"), false);
    assert.equal(isStaff(role), false);
    assert.equal(isAdminRole(role), false);
  }
  assert.equal(can("superadmin", "toString"), false);
  assert.equal(can("superadmin", "users:delete"), false);
});

test("staff, admin and rank order", () => {
  assert.deepEqual(ROLE_LIST.map(isStaff), [false, true, true, true]);
  assert.deepEqual(ROLE_LIST.map(isAdminRole), [false, false, true, true]);
  for (const [i, a] of ROLE_LIST.entries()) {
    for (const [j, b] of ROLE_LIST.entries()) assert.equal(outranks(a, b), i > j, `${a} > ${b}`);
  }
  assert.equal(outranks("superadmin", "root"), false);
});
