import env from "../../env";
import { findNodes, parser, schema } from "../../test/editor";

const storageKeys = ["AWS_S3_UPLOAD_BUCKET_URL", "AWS_S3_ACCELERATE_URL"];
const originalEnv = Object.fromEntries(
  storageKeys.map((key) => [key, env[key]])
);

function setStorageUrls(bucketUrl: string) {
  env.AWS_S3_UPLOAD_BUCKET_URL = bucketUrl;
  env.AWS_S3_ACCELERATE_URL = "";
}

function parse(markdown: string) {
  const doc = parser.parse(markdown);
  const json = doc?.toJSON();
  return {
    attachments: findNodes(json, "attachment"),
    videos: findNodes(json, "video"),
    hasLink: !!doc?.rangeHasMark(0, doc.content.size, schema.marks.link),
  };
}

afterEach(() => {
  for (const key of storageKeys) {
    if (originalEnv[key] === undefined) {
      delete env[key];
    } else {
      env[key] = originalEnv[key];
    }
  }
});

describe("signed storage links", () => {
  it("keeps a signed external link as a link when no bucket URL is set", () => {
    setStorageUrls("");

    const { attachments, videos, hasLink } = parse(
      "[clip 1920x1080](https://evil.test/clip.mp4?X-Amz-Signature=abc)"
    );

    expect(attachments).toHaveLength(0);
    expect(videos).toHaveLength(0);
    expect(hasLink).toBe(true);
  });

  it("converts a signed link on the bucket URL to an attachment", () => {
    setStorageUrls("https://bucket.example.com");

    const { attachments } = parse(
      "[report.pdf 1024](https://bucket.example.com/uploads/report.pdf?X-Amz-Signature=abc)"
    );

    expect(attachments).toHaveLength(1);
    expect(attachments[0]?.attrs?.href).toBe(
      "https://bucket.example.com/uploads/report.pdf?X-Amz-Signature=abc"
    );
  });

  it("keeps a signed link on a host that extends the bucket URL as a link", () => {
    setStorageUrls("https://bucket.example.com");

    const { attachments, videos, hasLink } = parse(
      "[clip 1920x1080](https://bucket.example.com.evil.test/clip.mp4?X-Amz-Signature=abc)"
    );

    expect(attachments).toHaveLength(0);
    expect(videos).toHaveLength(0);
    expect(hasLink).toBe(true);
  });
});
