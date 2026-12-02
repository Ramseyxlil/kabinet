import { describe, expect, it } from "vitest";
import { fcmV1Payload, pushChannel } from "../src/lib/senders.js";

describe("FCM push payload", () => {
  it("puts a NAFDAC alert on the alerts channel with the alert's tag, the white icon and private visibility", () => {
    const p = fcmV1Payload({ title: "NAFDAC alert for a pack", body: "Stop using it.", deepLink: "kabinet://alert/abc", priority: "critical" });
    expect(p.message.android.priority).toBe("HIGH");
    expect(p.message.android.notification).toMatchObject({ channel_id: "alerts", icon: "ic_stat_kabinet", visibility: "PRIVATE", tag: "alert:abc" });
    // The app reads the same tag to replace rather than duplicate.
    expect(p.message.data).toMatchObject({ tag: "alert:abc", channel: "alerts", deepLink: "kabinet://alert/abc" });
  });

  it("sends family pushes to the family channel and everything else to updates", () => {
    expect(pushChannel({ deepLink: "kabinet://family/f1/person/p1", priority: "normal" as never })).toBe("family");
    expect(pushChannel({ deepLink: "kabinet://digest", priority: "normal" as never })).toBe("general");
    expect(pushChannel({ priority: "critical" })).toBe("alerts");
  });

  it("has no tag when there is no link, so unrelated pushes never replace each other", () => {
    const p = fcmV1Payload({ title: "t", body: "b", priority: "normal" as never });
    expect(p.message.android.notification).not.toHaveProperty("tag");
    expect(fcmV1Payload({ title: "t", body: "b", deepLink: "kabinet://digest", priority: "normal" as never }).message.data.tag).toBe("digest:");
  });
});
