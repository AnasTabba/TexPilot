# Pakistani shop fabric-type dataset

Fabric-type labels (khaddar, lawn, karandi, cambric ...) from Pakistani clothing shops'
public product listings, with 224 px weave close-ups cut from the shirt in each photo.
Collected for an academic project only. The photos stay private and are not
redistributed; crops.csv keeps every crop's product page and image address.

## How it was made

- Label: the fabric the listing names for the shirt ("Shirt: Printed Khaddar"), else
  its title, else a description that names exactly one fabric. Tags are not used.
- Crops: a clothes-parsing model (segformer_b2_clothes) marks the shirt, or the legs for
  trousers; windows at least 95% on it with visible texture are kept, up to 3 per photo.
  Flat lays count only when every piece is the labelled fabric.
- Split by product, 70/15/15: no product's photos are on both sides.
- Classes need at least the run's minimum products with crops; dropped: {'wash_and_wear': 2, 'fleece': 1, 'karandi': 2, 'linen': 1, 'crepe': 1, 'chiffon': 1, 'cambric': 1}.
- Labels come from shop text and were not checked by hand.

## Crops per class

| Fabric | Products | Train | Val | Test |
|---|---:|---:|---:|---:|
| cotton | 3 | 10 | 7 | 0 |
| jacquard | 4 | 17 | 0 | 14 |
| khaddar | 12 | 53 | 13 | 29 |
| lawn | 3 | 13 | 12 | 0 |
| silk | 4 | 12 | 7 | 6 |

## Sources

| Shop | Photos | Crops |
|---|---:|---:|
| nishatlinen.com | 43 | 34 |
| www.beechtree.pk | 42 | 18 |
| www.bonanzasatrangi.com | 42 | 58 |
| www.edenrobe.com | 40 | 45 |
| www.gulahmedshop.com | 44 | 38 |

## Shops checked on 2026-12-16

Used only where robots.txt allows product pages and the terms don't forbid it.

- Used: www.gulahmedshop.com (robots allows products; terms page covers exchanges only)
- Used: nishatlinen.com (robots allows products; terms have no copying or scraping clause)
- Used: www.bonanzasatrangi.com (robots allows products; terms have no copying or scraping clause)
- Used: www.mariab.pk (robots allows products; terms have no copying or scraping clause)
- Used: www.beechtree.pk (robots allows products; terms page has no such clause)
- Used: www.edenrobe.com (robots allows products; terms have no copying or scraping clause)
- Not yet read: www.khaadi.com (Salesforce shop: robots allows product pages, no terms page found)
- Not yet read: pk.sapphireonline.pk (Salesforce shop: robots allows product pages, no terms page found)
- Skipped: www.junaidjamshed.com (terms: may not modify or copy the materials)
- Skipped: www.sanasafinaz.com (terms: you may not download content from this website)
- Skipped: www.limelight.pk (terms: not to reproduce, duplicate or copy without written permission)
- Skipped: www.alkaramstudio.com (disclaimer: any unauthorised copy is strictly prohibited)
- Skipped: zellbury.com (terms 12: not to spider, crawl or scrape)
- Skipped: www.generation.com.pk (terms 12: not to spider, crawl or scrape)
- Skipped: www.crossstitch.pk (terms: may not copy, publish or create derivative works)
