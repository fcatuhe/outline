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
  const storage = ownStorage();
  if (!url || !storage) {
    return false;
  }

  const origin = originOf(url);
  return (
    storage.bucketOrigins.includes(origin) ||
    (origin === storage.endpointOrigin &&
      url.pathname.startsWith(storage.bucketPrefix))
  );
}

// INFO: fc 03dec26 server/middlewares/csp.ts getBucketOrigins builds a similar list, deliberately different on accelerate, path-style parsing, the path check and a missing bucket name
function ownStorage() {
  const name = env.AWS_S3_UPLOAD_BUCKET_NAME;
  if (!name) {
    return undefined;
  }

  const bucketOrigins: string[] = [];
  let endpointOrigin: string | undefined;

  const accelerateUrl = parseUrl(env.AWS_S3_ACCELERATE_URL);
  if (accelerateUrl) {
    bucketOrigins.push(originOf(accelerateUrl));
  }

  const bucketUrl = parseUrl(env.AWS_S3_UPLOAD_BUCKET_URL);
  if (bucketUrl) {
    const { protocol, host } = bucketUrl;
    const label = name.toLowerCase();
    const isVirtualHost = host.startsWith(`${label}.`);
    const endpointHost = isVirtualHost
      ? host.substring(label.length + 1)
      : host;
    endpointOrigin = `${protocol}//${endpointHost}`;

    if (isVirtualHost || !isPathStyle()) {
      bucketOrigins.push(`${protocol}//${label}.${endpointHost}`);
    }
  }

  return { bucketOrigins, endpointOrigin, bucketPrefix: `/${name}/` };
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
