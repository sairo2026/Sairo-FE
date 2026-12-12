import type { APIRequestContext, Browser } from "@playwright/test";
import { forceCheck } from "./flows";
import { capturedMessage } from "./messages";
import { adminSession, enrollOperator, hasStoredOperator, operatorStepUp } from "./ops";

export async function prepareOperator(
  browser: Browser,
  request: APIRequestContext,
  name: string,
  roles: string[],
) {
  if (hasStoredOperator(name)) return;
  const recipient = `launch-${name}@example.com`;
  const admin = await adminSession(browser);
  try {
    await operatorStepUp(admin);
    await admin.page.goto("/ops/operators/invitations");
    await admin.page.getByLabel("이름", { exact: true }).fill(`출시 시험 ${roles.join(" ")}`);
    await admin.page.getByLabel("이메일", { exact: true }).fill(recipient);
    for (const role of roles) await forceCheck(admin.page.getByLabel(role, { exact: true }));
    await admin.page.getByRole("button", { name: "초대 보내기" }).click();
    const mail = await capturedMessage(request, "mail", recipient, {
      match: /ops\/invitations\/accept\?token=/,
    });
    const link = mail.body.match(/https?:\/\/\S+\/ops\/invitations\/accept\?token=\S+/)?.[0];
    if (!link) throw new Error("Operator invitation is missing from the local mail capture");
    const invitation = new URL(link);
    const operator = await enrollOperator(browser, name, invitation.pathname + invitation.search);
    await operator.context.close();
  } finally {
    await admin.context.close();
  }
}
