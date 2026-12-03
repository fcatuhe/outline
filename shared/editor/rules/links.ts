import type MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import env from "../../env";
import { isUrl } from "../../utils/urls";

function isParagraph(token: Token) {
  return token.type === "paragraph_open";
}

function isInline(token: Token) {
  return token.type === "inline";
}

function isLinkOpen(token: Token) {
  return token.type === "link_open";
}

function isLinkClose(token: Token) {
  return token.type === "link_close";
}

function isInStorage(href: string | null) {
  const url = parseUrl(href);
  if (!url) {
    return false;
  }

  const origin = originOf(url);
  const bucket = env.AWS_S3_UPLOAD_BUCKET_NAME;
  const { bucketOrigins, endpointOrigin } = storageOrigins();
  return (
    bucketOrigins.includes(origin) ||
    (!!bucket &&
      origin === endpointOrigin &&
      url.pathname.startsWith(`/${bucket}/`))
  );
}

// INFO: fc 03dec26 server/middlewares/csp.ts getBucketOrigins derives the same origins for the CSP, so change both together
function storageOrigins() {
  const bucketOrigins: string[] = [];
  let endpointOrigin: string | undefined;

  const accelerateUrl = parseUrl(env.AWS_S3_ACCELERATE_URL);
  if (accelerateUrl) {
    bucketOrigins.push(originOf(accelerateUrl));
  }

  const bucketUrl = parseUrl(env.AWS_S3_UPLOAD_BUCKET_URL);
  const bucket = env.AWS_S3_UPLOAD_BUCKET_NAME?.toLowerCase();
  if (bucketUrl && bucket) {
    const { protocol, host } = bucketUrl;
    const isVirtualHost = host.startsWith(`${bucket}.`);
    const endpointHost = isVirtualHost
      ? host.substring(bucket.length + 1)
      : host;
    endpointOrigin = `${protocol}//${endpointHost}`;

    if (isVirtualHost || !isPathStyle()) {
      bucketOrigins.push(`${protocol}//${bucket}.${endpointHost}`);
    }
  } else if (bucketUrl) {
    bucketOrigins.push(originOf(bucketUrl));
  }

  return { bucketOrigins, endpointOrigin };
}

function parseUrl(url: string | null | undefined) {
  if (!url || !isUrl(url, { requireHostname: true })) {
    return undefined;
  }

  return new URL(url);
}

function originOf({ protocol, host }: URL) {
  return `${protocol}//${host}`;
}

function isPathStyle() {
  return !["", "0", "false"].includes(
    String(env.AWS_S3_FORCE_PATH_STYLE ?? "true")
  );
}

function isAttachment(token: Token) {
  const href = token.attrGet("href");
  if (href?.includes("display=link")) {
    return false;
  }

  return (
    // internal
    // external (public share are pre-signed and this is a reasonable way of detecting them)
    href?.startsWith("/api/attachments.redirect") ||
    href?.startsWith("/api/files.get") ||
    href?.startsWith(`${env.URL}/api/files.get`) ||
    (isInStorage(href) && href?.includes("X-Amz-Signature"))
  );
}

export default function linksToNodes(md: MarkdownIt) {
  md.core.ruler.after("breaks", "attachments", (state) => {
    const tokens = state.tokens;
    let insideLink;

    for (let i = 0; i < tokens.length - 1; i++) {
      // once we find an inline token look through it's children for links
      if (isInline(tokens[i]) && isParagraph(tokens[i - 1])) {
        const tokenChildren = tokens[i].children || [];

        for (let j = 0; j < tokenChildren.length - 1; j++) {
          const current = tokenChildren[j];
          if (!current) {
            continue;
          }

          if (isLinkOpen(current)) {
            insideLink = current;
            continue;
          }

          if (isLinkClose(current)) {
            insideLink = null;
            continue;
          }

          // of hey, we found a link – lets check to see if it should be
          // converted to a file attachment
          if (insideLink && isAttachment(insideLink)) {
            const { content } = current;
            const parts = content.split(" ");
            const size = parts.pop();
            const title = parts.join(" ");

            if (size?.includes("x")) {
              // convert to video
              const token = new state.Token("video", "video", 0);
              token.attrSet("src", insideLink.attrGet("href") || "");
              token.attrSet("width", size.split("x")[0] || "0");
              token.attrSet("height", size.split("x")[1] || "0");
              token.attrSet("title", title);
              tokens.splice(i - 1, 3, token);
            } else {
              // convert to attachment token
              const token = new state.Token("attachment", "a", 0);
              token.attrSet("href", insideLink.attrGet("href") || "");
              token.attrSet("size", size || "0");
              token.attrSet("title", title);
              tokens.splice(i - 1, 3, token);
            }

            // delete the inline link – this makes the assumption that the
            // attachment is the only thing in the para.
            insideLink = null;
            break;
          }
        }
      }
    }

    return false;
  });
}
