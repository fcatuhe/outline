import env from "../../env";
import { findNodes, parser, schema } from "../../test/editor";

const storageKeys = [
  "AWS_S3_UPLOAD_BUCKET_URL",
  "AWS_S3_ACCELERATE_URL",
  "AWS_S3_UPLOAD_BUCKET_NAME",
  "AWS_S3_FORCE_PATH_STYLE",
];
const originalEnv = Object.fromEntries(
  storageKeys.map((key) => [key, env[key]])
);

function setStorage(storage: Record<string, string | boolean | undefined>) {
  for (const key of storageKeys) {
    if (storage[key] === undefined) {
      delete env[key];
    } else {
      env[key] = storage[key];
    }
  }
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

function expectLink(href: string) {
  const { attachments, videos, hasLink } = parse(`[clip 1920x1080](${href})`);

  expect(attachments).toHaveLength(0);
  expect(videos).toHaveLength(0);
  expect(hasLink).toBe(true);
}

function expectAttachment(href: string) {
  const { attachments } = parse(`[report.pdf 1024](${href})`);

  expect(attachments).toHaveLength(1);
  expect(attachments[0]?.attrs?.href).toBe(href);
}

afterEach(() => {
  setStorage(originalEnv);
});

describe("signed storage links", () => {
  it("keeps a signed external link as a link when no bucket URL is set", () => {
    setStorage({ AWS_S3_UPLOAD_BUCKET_URL: "", AWS_S3_ACCELERATE_URL: "" });

    expectLink("https://evil.test/clip.mp4?X-Amz-Signature=abc");
  });

  it("keeps a signed external link as a link when the storage keys are absent", () => {
    setStorage({});

    expectLink("https://evil.test/clip.mp4?X-Amz-Signature=abc");
  });

  it("keeps a signed link on the bucket URL as a link when no bucket name is set", () => {
    setStorage({ AWS_S3_UPLOAD_BUCKET_URL: "https://bucket.example.com" });
    expectLink("https://bucket.example.com/uploads/clip.mp4?X-Amz-Signature=a");

    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://s3.eu-central-1.amazonaws.com",
    });
    expectLink(
      "https://s3.eu-central-1.amazonaws.com/attacker-bucket/clip.mp4?X-Amz-Signature=a"
    );
  });

  it("keeps a signed link on the accelerate URL as a link when no bucket name is set", () => {
    setStorage({
      AWS_S3_ACCELERATE_URL: "https://accelerate.example.com",
      AWS_S3_UPLOAD_BUCKET_URL: "https://s3.eu-central-1.amazonaws.com",
    });

    expectLink("https://accelerate.example.com/clip.mp4?X-Amz-Signature=a");
    expectLink(
      "https://s3.eu-central-1.amazonaws.com/attacker-bucket/clip.mp4?X-Amz-Signature=a"
    );
  });

  it("converts a signed link on the bucket URL to an attachment", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://bucket.example.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "bucket",
    });

    expectAttachment(
      "https://bucket.example.com/uploads/report.pdf?X-Amz-Signature=abc"
    );
  });

  it("converts a signed link on a bucket URL with a trailing slash", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://bucket.example.com/",
      AWS_S3_UPLOAD_BUCKET_NAME: "bucket",
    });

    expectAttachment(
      "https://bucket.example.com/uploads/report.pdf?X-Amz-Signature=abc"
    );
    expectLink(
      "https://bucket.example.com.evil.test/clip.mp4?X-Amz-Signature=abc"
    );
  });

  it("keeps a signed link on a host that extends the bucket URL as a link", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://bucket.example.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "bucket",
    });

    expectLink(
      "https://bucket.example.com.evil.test/clip.mp4?X-Amz-Signature=abc"
    );
  });

  it("keeps a signed link whose user info names the bucket host as a link", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://bucket.example.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "bucket",
    });

    expectLink(
      "https://bucket.example.com@evil.test/clip.mp4?X-Amz-Signature=a"
    );
  });

  it("converts a signed link on the accelerate URL to an attachment", () => {
    setStorage({
      AWS_S3_ACCELERATE_URL: "https://accelerate.example.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "my-bucket",
    });

    expectAttachment(
      "https://accelerate.example.com/uploads/report.pdf?X-Amz-Signature=abc"
    );
    expectLink("https://evil.test/clip.mp4?X-Amz-Signature=abc");
  });

  it("converts a signed link on the bucket subdomain without path style", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://s3.eu-central-1.amazonaws.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "my-bucket",
      AWS_S3_FORCE_PATH_STYLE: "false",
    });

    expectAttachment(
      "https://my-bucket.s3.eu-central-1.amazonaws.com/uploads/report.pdf?X-Amz-Signature=abc"
    );
    expectLink(
      "https://other-bucket.s3.eu-central-1.amazonaws.com/clip.mp4?X-Amz-Signature=abc"
    );
  });

  it("converts a signed link on the bucket subdomain when the client gets path style as a boolean", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://s3.eu-central-1.amazonaws.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "my-bucket",
      AWS_S3_FORCE_PATH_STYLE: false,
    });

    expectAttachment(
      "https://my-bucket.s3.eu-central-1.amazonaws.com/uploads/report.pdf?X-Amz-Signature=abc"
    );
  });

  it("keeps a signed link on the bucket subdomain as a link with path style on by default", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://s3.eu-central-1.amazonaws.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "my-bucket",
    });

    expectAttachment(
      "https://s3.eu-central-1.amazonaws.com/my-bucket/report.pdf?X-Amz-Signature=abc"
    );
    expectLink(
      "https://my-bucket.s3.eu-central-1.amazonaws.com/clip.mp4?X-Amz-Signature=abc"
    );
  });

  it("converts signed links on both forms of a virtual-host bucket URL", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL:
        "https://my-bucket.s3.eu-central-1.amazonaws.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "my-bucket",
      AWS_S3_FORCE_PATH_STYLE: "true",
    });

    expectAttachment(
      "https://my-bucket.s3.eu-central-1.amazonaws.com/uploads/report.pdf?X-Amz-Signature=abc"
    );
    expectAttachment(
      "https://s3.eu-central-1.amazonaws.com/my-bucket/report.pdf?X-Amz-Signature=abc"
    );
    expectLink(
      "https://other-bucket.s3.eu-central-1.amazonaws.com/clip.mp4?X-Amz-Signature=abc"
    );
  });

  it("keeps a signed link into another bucket on the endpoint as a link without path style", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL:
        "https://my-bucket.s3.eu-central-1.amazonaws.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "my-bucket",
      AWS_S3_FORCE_PATH_STYLE: "false",
    });

    expectLink(
      "https://s3.eu-central-1.amazonaws.com/attacker-bucket/clip.mp4?X-Amz-Signature=a"
    );
    expectLink(
      "https://s3.eu-central-1.amazonaws.com/clip.mp4?X-Amz-Signature=a"
    );
    expectAttachment(
      "https://s3.eu-central-1.amazonaws.com/my-bucket/report.pdf?X-Amz-Signature=a"
    );
  });

  it("keeps a signed link into another bucket on the endpoint as a link with path style", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://s3.eu-central-1.amazonaws.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "my-bucket",
    });

    expectLink(
      "https://s3.eu-central-1.amazonaws.com/attacker-bucket/clip.mp4?X-Amz-Signature=a"
    );
    expectLink(
      "https://s3.eu-central-1.amazonaws.com/clip.mp4?X-Amz-Signature=a"
    );
    expectLink(
      "https://s3.eu-central-1.amazonaws.com/my-bucket-2/clip.mp4?X-Amz-Signature=a"
    );
    expectLink(
      "https://s3.eu-central-1.amazonaws.com/my-bucket/../attacker-bucket/clip.mp4?X-Amz-Signature=a"
    );
    expectLink(
      "https://s3.eu-central-1.amazonaws.com/my-bucket/%2e%2e/attacker-bucket/clip.mp4?X-Amz-Signature=a"
    );
    expectLink(
      "https://s3.eu-central-1.amazonaws.com//my-bucket/clip.mp4?X-Amz-Signature=a"
    );
  });

  it("keeps a signed link into another bucket on the endpoint as a link with an accelerate URL", () => {
    setStorage({
      AWS_S3_ACCELERATE_URL: "https://my-bucket.s3-accelerate.amazonaws.com",
      AWS_S3_UPLOAD_BUCKET_URL: "https://s3.eu-central-1.amazonaws.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "my-bucket",
      AWS_S3_FORCE_PATH_STYLE: "false",
    });

    expectLink(
      "https://s3.eu-central-1.amazonaws.com/attacker-bucket/clip.mp4?X-Amz-Signature=a"
    );
    expectAttachment(
      "https://my-bucket.s3-accelerate.amazonaws.com/report.pdf?X-Amz-Signature=a"
    );
  });

  it("matches the bucket host whatever the case of the bucket name", () => {
    setStorage({
      AWS_S3_UPLOAD_BUCKET_URL: "https://s3.eu-central-1.amazonaws.com",
      AWS_S3_UPLOAD_BUCKET_NAME: "My-Bucket",
      AWS_S3_FORCE_PATH_STYLE: "false",
    });

    expectAttachment(
      "https://my-bucket.s3.eu-central-1.amazonaws.com/report.pdf?X-Amz-Signature=a"
    );
    expectAttachment(
      "https://s3.eu-central-1.amazonaws.com/My-Bucket/report.pdf?X-Amz-Signature=a"
    );
  });

  it("matches nothing when the storage URL has no host", () => {
    setStorage({ AWS_S3_UPLOAD_BUCKET_URL: "https://" });
    expectLink("https://evil.test/clip.mp4?X-Amz-Signature=abc");

    setStorage({ AWS_S3_UPLOAD_BUCKET_URL: "/" });
    expectLink("/clip.mp4?X-Amz-Signature=abc");
  });
});
