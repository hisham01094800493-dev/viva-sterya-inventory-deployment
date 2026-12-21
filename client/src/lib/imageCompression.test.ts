import { describe, expect, it } from "vitest";
import { resolveImageContentType, snapshotImageFile } from "./imageCompression";

describe("صيغ صورة الإذن", () => {
  it("accepts camera files whose mime type is missing when their JPG extension is valid", () => {
    expect(resolveImageContentType({ name: "permit.jpg", type: "" } as File)).toBe("image/jpeg");
  });

  it("keeps supported PNG and WEBP files in their original format during fallback", () => {
    expect(resolveImageContentType({ name: "permit.png", type: "image/png" } as File)).toBe("image/png");
    expect(resolveImageContentType({ name: "permit.webp", type: "image/webp" } as File)).toBe("image/webp");
  });

  it("copies the selected image bytes into a stable in-memory file", async () => {
    const selected = new File(["camera image"], "camera.jpg", { type: "image/jpeg", lastModified: 123 });
    const snapshot = await snapshotImageFile(selected);

    expect(snapshot).not.toBe(selected);
    expect(snapshot.name).toBe("camera.jpg");
    expect(snapshot.type).toBe("image/jpeg");
    expect(snapshot.lastModified).toBe(123);
    expect(await snapshot.text()).toBe("camera image");
  });
});
