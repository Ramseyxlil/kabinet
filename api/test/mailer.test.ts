import { describe, expect, it } from "vitest";
import { emailMessage } from "../src/lib/mailer.js";
import { otpEmail } from "../src/lib/otp.js";

describe("outgoing email", () => {
  it("sends from the one Kabinet sender with Reply-To to the owner", () => {
    const m = emailMessage({ to: "user@example.com", subject: "Hi", text: "Body" }, "kabinet@izusoft.tech", "abdulrafiu@izusoft.tech");
    expect(m.senderAddress).toBe("kabinet@izusoft.tech");
    expect(m.replyTo).toEqual([{ address: "abdulrafiu@izusoft.tech" }]);
    expect(m.recipients.to).toEqual([{ address: "user@example.com" }]);
  });

  it("refuses the Azure managed domain sender and a missing sender", () => {
    expect(() => emailMessage({ to: "a@example.com", subject: "s", text: "t" }, "DoNotReply@abc.azurecomm.net", "x@izusoft.tech")).toThrow(/managed domain/);
    expect(() => emailMessage({ to: "a@example.com", subject: "s", text: "t" }, "", "x@izusoft.tech")).toThrow(/not set/);
  });

  it("builds sign-in code emails for the shared mailer, in both languages", () => {
    expect(otpEmail("a@example.com", "123456", "en")).toMatchObject({ to: "a@example.com", subject: "Your Kabinet code is 123456" });
    expect(otpEmail("a@example.com", "123456", "pcm").text).toContain("123456");
  });
});
