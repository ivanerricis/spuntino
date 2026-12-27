---
title: Maps and more places
description: Set up tiles, address search and suggestions, and add venues from Overture Maps.
---

# Maps and more places

This page explains where map images and address search come from, and how to add venues that OpenStreetMap does not know. It is for administrators.

## Maps

The default is OpenStreetMap.

- **Tile address:** an https address with `{z}`, `{x}` and `{y}` (and `{s}` for subdomains). Users' browsers load the tiles straight from there.
- **Attribution:** the text shown on the map. Follow the licence of the provider you choose.
- **Address search service:** Nominatim compatible. Searches go through the Spuntino server, which sends at most one per second and remembers the results for a day.
- **Suggestions service:** Photon compatible, for the results that appear while typing in "Find the place" (Nominatim does not allow search-as-you-type). It also goes through the server, at most 4 requests per second and 60 per minute per user, with the same cache. Leave it empty to turn suggestions off: the Search button keeps working. The default is the public server `https://photon.komoot.io`.
- **Address search on:** when off, there is no search and no auto-fill from the map point.

::: info Note
The public OpenStreetMap tiles and search have usage rules meant for modest traffic: for an instance with many users consider a dedicated provider or your own Nominatim and Photon server. No Google key is needed: "Open in Google Maps" is a plain link.
:::

## More places (Overture) {#overture}

OpenStreetMap does not know every venue. From **Settings → Administration → Maps**, in the **More places** card, you can add those from the places dataset of the [Overture Maps Foundation](https://overturemaps.org). It is off by default: nothing changes until you choose a region.

### Which venues

Only those with a Meta source and a confidence of at least 0.7. In Campania that is about 15,700 venues that OpenStreetMap does not have, against the 9,854 it has.

### How they arrive

A GitHub action of the repository ([`.github/workflows/overture-data.yml`](https://github.com/ivanerricis/spuntino/blob/main/.github/workflows/overture-data.yml), script [`scripts/overture/extract.ts`](https://github.com/ivanerricis/spuntino/blob/main/scripts/overture/extract.ts), command `pnpm overture:extract`) runs once a month:

- it reads the latest Overture version and keeps only places to eat and drink: restaurants of every kind, pizzerias, bars, cafés, ice cream shops, bakeries, pastry shops, pubs, wine bars, beer halls and the like;
- it splits them by the 20 Italian regions;
- it publishes an `overture-<Overture version>` release with one `overture-IT-xx.ndjson.gz` file per region, one `overture-contacts-IT-xx.ndjson.gz` with phones and websites, `SHA256SUMS`, `manifest.json` and the build attestations.

The data release is never marked as "latest": app updates and `get.sh` ignore it. The last 2 are kept, the others are deleted. The action stops if a region is empty or if the total drops by more than 30%.

### Choosing the regions

In the card you choose the regions (you have to re-authenticate with password and code). For each region you see the status, the number of venues, the date of the data and, if it failed, the reason. **Update now** downloads the latest data right away. Removing a region deletes its venues.

### Automatic update

Once a day (the first time about 2 minutes after start-up) the server checks the releases of the repository, the same one used to check for new versions and with the same `UPDATE_CHECK_REPO` setting. If there is a newer data release, it downloads the chosen regions again in the background.

- The server checks the SHA-256 digest of every file against `SHA256SUMS`. It does not check the attestations: if you want to do it by hand, `gh attestation verify <file> --repo <owner>/<repository>`.
- Limits: 30 MB per file and 300,000 venues.
- The request sends nothing about your installation.
- Phones and websites are in a file of their own, in the data releases published from the end of December 2026. If it is missing or not valid, the venues are imported anyway, without them.
- If the download fails the previous data stays, and the region shows the reason.
- With `UPDATE_CHECK_REPO=off` no check or download ever starts.

### Where they appear

While typing in "Find the place" and with the Search button, the results are merged: OpenStreetMap first, then the Overture venues that are not duplicates (same or similar name within 150 m), at most 8. Results in Italy come first; if the user shared their location, among those with every word of the search the closest win, whichever source they come from. Nominatim and Photon get the location from the server, rounded to about 10 km and with nothing about the user. If Photon or Nominatim do not answer, the Overture ones still appear. Below the list, when there is an Overture venue, the credit mentions Overture Maps Foundation. The category is suggested from the Overture category, as with OpenStreetMap.

### Space and backups

In the file each venue weighs about 90 bytes; a region like Campania takes a few MB in the database. Overture venues are **not included in backups**: they can be downloaded again. After a restore the server downloads the chosen regions again by itself.

### Licences and network

Overture places are under the CDLA-Permissive-2.0 licence, with parts under Apache-2.0 (Foursquare) and CC0. The attribution is "© OpenStreetMap contributors, Overture Maps Foundation".

You need outbound HTTPS access to github.com and to the servers GitHub distributes files from, as for the new version check.
