export interface SitePageDefinition {
  slug: string;
  label: string;
  title: string;
}

interface SiteShellOptions {
  companyName: string;
  currentSlug: string;
  title: string;
  pages: SitePageDefinition[];
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function brandMark(companyName: string): string {
  const initials = companyName.match(/[A-Z]/g)?.join("").slice(0, 2);
  if (initials && initials.length > 0) {
    return initials;
  }

  const compact = companyName.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
  return compact || "LV";
}

export function pageFileName(slug: string): string {
  return slug === "index" ? "index.html" : `${slug}.html`;
}

function pageRoute(slug: string): string {
  return `./${pageFileName(slug)}`;
}

function replaceTitle(html: string, title: string): string {
  const safeTitle = escapeHtml(title);
  if (/<title>.*?<\/title>/i.test(html)) {
    return html.replace(/<title>.*?<\/title>/i, `<title>${safeTitle}</title>`);
  }

  return html.replace(/<head>/i, `<head><title>${safeTitle}</title>`);
}

function buildHeader(
  companyName: string,
  currentSlug: string,
  pages: SitePageDefinition[],
): string {
  const safeCompanyName = escapeHtml(companyName);
  const navLinks = pages
    .map((page) => {
      const active = page.slug === currentSlug;
      const safeLabel = escapeHtml(page.label);
      return `<a class="site-nav-link" data-site-nav-link="true" data-active="${String(active)}"${active ? ' aria-current="page"' : ""} href="${pageRoute(page.slug)}">${safeLabel}</a>`;
    })
    .join("");

  return `
<nav class="site-header-shell" data-site-header="true">
  <div class="site-header-inner">
    <a class="site-brand" href="${pageRoute("index")}" aria-label="${safeCompanyName} Home">
      <span class="site-brand-mark">${escapeHtml(brandMark(companyName))}</span>
      <span class="site-brand-copy">
        <span class="site-brand-name">${safeCompanyName}</span>
        <span class="site-brand-meta">Industrial OEM / ODM</span>
      </span>
    </a>
    <div class="site-nav" aria-label="Primary navigation">
      ${navLinks}
    </div>
    <a class="site-header-cta" href="${pageRoute("contact")}">Request Quote</a>
  </div>
</nav>`.trim();
}

function upsertSiteStyle(html: string): string {
  const style = `
<style data-site-shell-style="true">
.site-header-shell{position:fixed;top:0;left:0;right:0;z-index:60;background:rgba(248,249,255,.88);backdrop-filter:blur(14px);border-bottom:1px solid rgba(194,198,212,.75);box-shadow:0 10px 30px rgba(22,28,36,.06)}
.site-header-inner{max-width:1280px;margin:0 auto;padding:18px 24px;display:flex;align-items:center;gap:24px}
.site-brand{display:inline-flex;align-items:center;gap:12px;flex:0 0 auto;color:#161c24;text-decoration:none}
.site-brand-mark{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:10px;background:linear-gradient(135deg,#003f87 0%,#115cb9 100%);color:#fff;font-size:11px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;box-shadow:0 8px 20px rgba(17,92,185,.18)}
.site-brand-copy{display:flex;flex-direction:column;gap:2px;line-height:1}
.site-brand-name{font-size:18px;font-weight:800;letter-spacing:-.04em;color:#0f172a}
.site-brand-meta{font-size:10px;font-weight:700;letter-spacing:.24em;text-transform:uppercase;color:#526478}
.site-nav{display:flex;align-items:center;justify-content:center;gap:28px;flex:1 1 auto;min-width:0;overflow-x:auto;scrollbar-width:none}
.site-nav::-webkit-scrollbar{display:none}
.site-nav-link{position:relative;padding:6px 0;font-size:11px;font-weight:800;letter-spacing:.22em;text-transform:uppercase;color:#526478;text-decoration:none;white-space:nowrap;transition:color .2s ease}
.site-nav-link:hover{color:#161c24}
.site-nav-link[data-active="true"]{color:#003f87}
.site-nav-link[data-active="true"]::after{content:"";position:absolute;left:0;right:0;bottom:-19px;height:2px;border-radius:999px;background:#003f87}
.site-header-cta{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;padding:12px 18px;border-radius:10px;background:#003f87;color:#fff;text-decoration:none;font-size:11px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;transition:background .2s ease,transform .2s ease}
.site-header-cta:hover{background:#0056b3}
.site-header-cta:active{transform:translateY(1px)}
@media (max-width:900px){.site-header-inner{gap:16px;padding:16px 20px}.site-brand-mark{width:34px;height:34px}.site-brand-meta{display:none}.site-nav{justify-content:flex-start;gap:18px}.site-nav-link[data-active="true"]::after{bottom:-17px}.site-header-cta{display:none}}
</style>`.trim();

  if (/<style data-site-shell-style="true">[\s\S]*?<\/style>/i.test(html)) {
    return html.replace(/<style data-site-shell-style="true">[\s\S]*?<\/style>/i, style);
  }

  return /<\/head>/i.test(html)
    ? html.replace(/<\/head>/i, `${style}\n</head>`)
    : `${style}\n${html}`;
}

function replaceLeadingNav(html: string, headerHtml: string): string {
  if (/<nav\b[^>]*>[\s\S]*?<\/nav>/i.test(html)) {
    return html.replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/i, headerHtml);
  }

  return /<body[^>]*>/i.test(html)
    ? html.replace(/<body[^>]*>/i, (match) => `${match}\n${headerHtml}`)
    : `${headerHtml}\n${html}`;
}

function buildSiteScript(
  companyName: string,
  currentSlug: string,
  pages: SitePageDefinition[],
): string {
  const routeMap = Object.fromEntries(
    pages.map((page) => [page.slug, pageRoute(page.slug)]),
  );

  return `
<script data-site-shell-script="true">
(() => {
  const routes = ${JSON.stringify(routeMap)};
  const matchers = [
    { test: /\\bhome\\b/i, href: routes.index },
    { test: /\\babout\\b/i, href: routes.about },
    { test: /\\bcontact\\b/i, href: routes.contact },
    { test: /\\bblog\\b/i, href: routes.blog },
  ];
  const isPatchableHref = (href) => !href || href === "#" || href === "/" || href.startsWith("javascript:");
  const patchNode = (node, href) => {
    if (node.tagName === "A") {
      node.setAttribute("href", href);
      node.removeAttribute("target");
    } else if (node.tagName === "BUTTON") {
      node.style.cursor = "pointer";
      node.addEventListener("click", () => { window.location.href = href; });
    }
  };
  document.querySelectorAll("a, button").forEach((node) => {
    if (node.closest("[data-site-header='true']")) return;
    const text = (node.textContent || "").trim();
    if (!text || text.length > 40) return;
    const match = matchers.find((entry) => entry.test.test(text));
    if (!match) return;
    if (node.tagName === "A") {
      const href = node.getAttribute("href") || "";
      if (!isPatchableHref(href) && !href.endsWith(".html")) return;
    }
    patchNode(node, match.href);
  });
  document.documentElement.setAttribute("data-site-company", ${JSON.stringify(companyName)});
  document.documentElement.setAttribute("data-site-page", ${JSON.stringify(currentSlug)});
})();
</script>`.trim();
}

function upsertSiteScript(html: string, script: string): string {
  const existingPattern =
    /<script(?:\s+data-site-shell-script="true")?[^>]*>\s*\(\(\)\s*=>\s*\{[\s\S]*?data-site-company[\s\S]*?<\/script>/i;

  if (existingPattern.test(html)) {
    return html.replace(existingPattern, script);
  }

  return /<\/body>/i.test(html)
    ? html.replace(/<\/body>/i, `${script}\n</body>`)
    : `${html}\n${script}`;
}

export function applySiteShell(html: string, options: SiteShellOptions): string {
  let output = replaceTitle(html, options.title);
  output = upsertSiteStyle(output);
  output = replaceLeadingNav(
    output,
    buildHeader(options.companyName, options.currentSlug, options.pages),
  );
  output = upsertSiteScript(
    output,
    buildSiteScript(options.companyName, options.currentSlug, options.pages),
  );
  return output;
}
