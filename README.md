# keramapke.nl

The website of **Keramapke**, Mapke's ceramics studio (_keramiek_ + Mapke):
funky, wobbly, colourful, and mostly lemons.

The home page has Mapke's lemon-shaped studio sign: click it and it turns
over, and the back says "Coming soon!". There is a work page with her coffee
cups (and one of her drawings), an about page with her photos, and a shop
page that is coming soon. Every page has the cup from the sign (home) and
"work", "shop" and "about" in the sign's own letters.

## How it works

Plain static files: HTML, CSS and one small script. Netlify publishes the
`site/` folder on every push to `main`.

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
netlify.toml           Netlify settings and headers
scripts/check.py       the check that runs before every deploy
design/                reference photos and notes (not published)
```

Preview locally:

```sh
python3 -m http.server --directory site 8000   # then open http://localhost:8000
```

The sign's two sides are SVGs traced from a photo of the real sign
(`design/reference/`). The back's "Coming soon!" and the header's "work",
"shop" and "about" are built from the letters on the front (the W is her M
upside down); the header's letters are a deeper shade of her lilac, so they
read on the sky blue. Without WebGL the sign turns over flat, in CSS; without
JavaScript it is just the picture of the front.

Check before you push. Netlify runs the same check on every deploy, and a
change that fails it doesn't go live:

```sh
python3 scripts/check.py
```

## Photos

Remove a photo's metadata before adding it: phone photos often record the
place where they were taken. ImageOptim (Mac), squoosh.app or
`exiftool -all= photo.jpg` all do this. Convert iPhone and iPad photos from
Display P3 to sRGB first, or their colours look faded once the colour profile
is gone. The check refuses photos that still carry metadata.

## When a page changes

Set its `lastmod` in `site/sitemap.xml` to that day. Apps that show link
previews (WhatsApp, iMessage) keep the old one; share the link with `?v=2` on
the end to see the new one.
