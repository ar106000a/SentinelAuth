# SentinelAuth brand

The mark is a keyhole inside a risk gauge: sign-in, scored. The gauge uses
the dashboard's risk colours, low to high.

| File                                                   | Use                                                                                       |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `sentinelauth-icon.svg`, `png/sentinelauth-icon-*.png` | App icon on its dark tile: avatars, Google consent screen (120 px), UptimeRobot, favicons |
| `png/sentinelauth-company-300.png`                     | The icon with square corners and no transparency, for company pages (LinkedIn)            |
| `sentinelauth-mark.svg`                                | Mark alone, for dark backgrounds                                                          |
| `sentinelauth-mark-light.svg`                          | Mark alone, for light backgrounds                                                         |
| `sentinelauth-logo-dark.svg` / `-light.svg`            | Mark + wordmark, for dark / light backgrounds                                             |
| `png/sentinelauth-social-1200x627.png`                 | Link previews and LinkedIn posts                                                          |

## Colours

|                         | Dark                          | Light                         |
| ----------------------- | ----------------------------- | ----------------------------- |
| Background              | `#0b0d10`                     | `#ffffff`                     |
| Keyhole, "Sentinel"     | `#e7e9ea`                     | `#0b0d10`                     |
| "Auth"                  | `#8b92a0`                     | `#5b6270`                     |
| Gauge: low / mid / high | `#2ed573` `#ffb020` `#ff3b5c` | `#17a653` `#e09400` `#e5193f` |

The wordmark is Space Grotesk SemiBold (600), converted to outlines, so the
files need no font installed.

## Rebuilding

`source/build.py` generates every SVG. It needs Python with `fonttools`,
`brotli` and `uharfbuzz`:

    python source/build.py ../dashboard/app/fonts/space-grotesk-latin-wght.woff2 .
