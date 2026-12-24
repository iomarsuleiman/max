# Landing assets and motion

The landing draws its product pictures in HTML and CSS (the "Made for your mind" window, the sample form, the product pages' visuals), so there are no screenshots to capture or keep in sync. Keep any sample content generic: no real workspace data.

## Typography and interaction

Arc's current hero uses the commercially licensed Exposure typeface. Max uses the approved free Fraunces alternative, with similar headline proportions and spacing. It does not redistribute Arc's fonts or logos.

The Max logo tracks angular edge gestures and center pulls. Recent pointer samples determine the release; animation coasts to full turns, springs position and scale home, and sleeps at rest. Cancellation, pointer capture loss, page visibility, keyboard controls, and reduced motion are covered by focused tests.

## Public pages

`lib/marketing/pages.ts` lists Max's own public pages. Page metadata, share images (`/api/og?page=<path>`), the sitemap and `/llms.txt` all come from it, so add a new public page there first. The tagline and pitch live there too.
