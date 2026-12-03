# keramapke.nl

The website of **Keramapke**, Mapke's ceramics studio (_keramiek_ + Mapke):
funky, wobbly, colourful, and mostly lemons.

**Status:** a small "coming soon" site on a sky-blue page. The home page has
Mapke's lemon-shaped studio sign: click it and it turns over, and the back
says "Coming soon!". There is a work page with her coffee cups (and one of
her drawings), an about page with her photos, and a shop page that is coming
soon. Every page has the cup from the sign (home) and "work", "shop" and
"about" in the sign's own letters.

## How it works

Plain static files: HTML, CSS and one small script. Netlify publishes the
`site/` folder and redeploys on every push to `main`, the same way as
daandouwe.com.

```
site/                  everything in here is public
  index.html           home: the studio sign, and Instagram
  work/index.html      her work: coffee cups, and a drawing of hers
  about/index.html     about Mapke, with two photos
  shop/index.html      the shop: coming soon
  404.html             page not found
  css/style.css        all styling
  js/sign.js           turns the sign over: a 3D model drawn with WebGL
  js/slab.js           that model: the sign's outline as a 1 cm slab
  images/              both sides of the sign, the mug (and the mug knocked
                       over, for when you point at it), the words in the
                       header, the photos, her drawing, the link previews
  favicon.*            the mug from the sign, as the tab icon
  apple-touch-icon.png the same mug, for Safari (favourites, share sheet)
  robots.txt           search engines welcome; where the sitemap is
  sitemap.xml          every page, for search engines
netlify.toml           Netlify settings and security headers
scripts/check.py       safety check, runs before every deploy
design/                reference photos and notes (not published)
```

Preview locally:

```sh
python3 -m http.server --directory site 8000   # then open http://localhost:8000
```

The sign's two sides are SVGs traced from a photo of the real sign
(`design/reference/`). The back's "Coming soon!" and the header's "work",
"shop" and "about" are built from the letters on the front (the W is her M
upside down); the header's letters are a
deeper shade of her lilac, so they read on the sky blue. Without WebGL the sign turns over flat, in CSS; without
JavaScript it is just the picture of the front.

Check before you push (Netlify runs the same check on every deploy):

```sh
python3 scripts/check.py
```

## Security

The site is deliberately just files. There is:

- no forms, no login or admin page, no CMS;
- one script of our own, the turning sign: it loads nothing but the two
  pictures already on the page, sends nothing anywhere and stores nothing;
- no Netlify Functions, Edge Functions, Forms, Identity or build plugins;
- no dependencies (nothing from npm or pip), so nothing to install or patch;
- no secrets, API keys or environment variables anywhere;
- no cookies, analytics or third-party requests: styles, images and fonts all
  come from the site itself, so visitors aren't tracked and no cookie banner
  is needed. Instagram is only linked to; nothing is loaded from it.

Only `site/` is published, so this README, the Netlify settings, the check
script and the design folder are never served.

Every response carries strict headers (see `netlify.toml`): a
Content-Security-Policy that allows nothing but the site's own stylesheet,
images, fonts and scripts (`default-src 'none'`: no inline code, no
connections anywhere, and Trusted Types so a script can't turn text into
HTML),
HSTS, no framing, `nosniff`, a strict referrer policy, and a permissions
policy that switches off camera, microphone, location and payments.

`scripts/check.py` is Netlify's build command, so a change that breaks these
rules fails the deploy instead of going live. It checks for inline scripts,
scripts that use the network or browser storage or build HTML from text,
forms, inline styles, files from other websites, server code, dependency
files, secrets files, loosened headers and broken links. And it keeps the
site findable: every page needs a title, a description and its canonical
address, `sitemap.xml` must list every page, and nothing may tell search
engines to stay away (only the not-found page does).

It also refuses photos that still carry EXIF/XMP metadata: phone photos often
contain the GPS location where they were taken (her home or studio). Strip it
before adding a photo, for example with ImageOptim (Mac), squoosh.app, or
`exiftool -all= photo.jpg`. Pictures from an iPhone or iPad are often in
Display P3 colour: convert them to sRGB first, or stripping the colour
profile with the metadata makes their colours look faded.

## Search engines

Google may list every page. What helps it:

- Each page has a `<title>` and a `<meta name="description">` (the blue link
  and the text under it in Google), and a canonical link to its address on
  `https://www.keramapke.nl`, so `keramapke.netlify.app` doesn't count as a
  second copy of the site.
- The `og:` tags are what WhatsApp, iMessage and others show when someone
  shares a link: title, text and picture. Apps keep a preview they have
  already shown; to see a new one, share the link with `?v=2` on the end.
- `sitemap.xml` lists every page, with the photos of the work page. When a
  page changes, set its `lastmod` to that day. `robots.txt` points to it.
- The home page carries structured data (JSON-LD, in a
  `<script type="application/ld+json">` that holds data and runs nothing):
  the site's name, "Keramapke Studio", its Instagram, and that it is in
  Amsterdam. Test it with Google's
  [Rich Results Test](https://search.google.com/test/rich-results).
- The words people might search for are in the pages themselves: lemon
  ceramics, wonky cappuccino cups, ceramics studio, Amsterdam.

To get listed sooner, and to see what people search for, add the site to
[Google Search Console](https://search.google.com/search-console): add the
domain `keramapke.nl`, prove it is yours with the TXT record it gives you
(at the registrar, like the other DNS records), then submit
`https://www.keramapke.nl/sitemap.xml` under Sitemaps.

## Deploying (one time)

1. In Netlify: **Add new project → Import an existing project → GitHub**,
   then pick `daandouwe/keramapke`. If it isn't listed, give Netlify's GitHub
   app access to this repository.
2. Keep the build settings Netlify reads from `netlify.toml` (publish
   directory `site`, build command `python3 scripts/check.py`). Don't add
   environment variables.
3. Deploy. The site is now on `https://<random-name>.netlify.app`. Rename the
   project to `keramapke` under Project configuration so that address
   becomes `keramapke.netlify.app`.
4. Make sure 2FA is on for both Netlify and GitHub.

## Domain: keramapke.nl

1. Buy `keramapke.nl` at a Dutch registrar, separately from Netlify. That way
   a later move (to Squarespace, say) only changes DNS records and never
   needs a domain transfer.
2. In Netlify: **Domain management → Add a domain → `www.keramapke.nl`**.
   Netlify adds `keramapke.nl` too and redirects it to `www`.
3. At the registrar, add the records Netlify shows. With the registrar's
   own DNS that is:
   - `www`: CNAME to `keramapke.netlify.app`
   - `@` (the bare domain): ALIAS/ANAME to `apex-loadbalancer.netlify.com`
     if the registrar offers it, otherwise an A record to Netlify's load
     balancer IP from the Netlify docs.
4. Netlify then issues the HTTPS certificate (Let's Encrypt) automatically.
   DNS changes can take up to a day to spread.
5. Turn on 2FA at the registrar, and leave DNSSEC on (Dutch registrars
   usually enable it by default).
6. While there's no email on the domain, add these records so nobody can
   send mail pretending to be `@keramapke.nl`:

   | Type | Name     | Value                   |
   | ---- | -------- | ----------------------- |
   | MX   | `@`      | `0 .` (a "null MX")     |
   | TXT  | `@`      | `v=spf1 -all`           |
   | TXT  | `_dmarc` | `v=DMARC1; p=reject;`   |

   When she gets a mailbox, replace them with the mail provider's records.

Netlify's docs:
[configure external DNS](https://docs.netlify.com/manage/domains/configure-domains/configure-external-dns/).

## Launch checklist

- [x] About page: her photos (metadata stripped) and text, adapted from her
      Instagram announcement
- [x] Instagram link, @keramapke
- [x] Work page: her coffee cups, and her drawing of a stack of them
- [ ] An email address, once she has one
- [x] Let search engines in (the `X-Robots-Tag: noindex` header is gone)
- [x] Share image (`og:image`): the mug on the sky blue, `images/share.jpg`
      (the work page shows its cups, `images/work-share.jpg`)
- [x] Icons without a background: `favicon.svg`, `favicon.ico` and
      `apple-touch-icon.png`
- [x] Add `og:url`, a canonical link, a `sitemap.xml` and a `robots.txt`
- [ ] Add keramapke.nl to Google Search Console and submit the sitemap
- [ ] Put `www.keramapke.nl` in the Instagram bio: links to the site help
      Google find it and trust it
- [ ] Once the studio has an address: a Google Business Profile, so it
      shows up on Maps for "ceramics studio Amsterdam"
- [ ] Run keramapke.nl through [MDN HTTP Observatory](https://developer.mozilla.org/en-US/observatory)
