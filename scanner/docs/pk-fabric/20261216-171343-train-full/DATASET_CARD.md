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
- Classes need at least the run's minimum products with crops; dropped: {'fleece': 32, 'denim': 46, 'georgette': 14, 'jersey': 38, 'wool': 44, 'satin': 35, 'organza': 53, 'dhanak': 1, 'crepe': 26, 'boski': 12, 'marina': 11}.
- Labels come from shop text and were not checked by hand.

## Crops per class

| Fabric | Products | Train | Val | Test |
|---|---:|---:|---:|---:|
| cambric | 488 | 2238 | 498 | 393 |
| chiffon | 90 | 488 | 88 | 78 |
| cotton | 892 | 3720 | 881 | 824 |
| dobby | 266 | 1148 | 267 | 227 |
| jacquard | 418 | 1907 | 388 | 467 |
| karandi | 315 | 1816 | 277 | 325 |
| khaddar | 1162 | 5908 | 1187 | 1372 |
| lawn | 1198 | 6480 | 1158 | 1352 |
| linen | 153 | 717 | 177 | 133 |
| net | 90 | 521 | 89 | 43 |
| silk | 265 | 1115 | 339 | 374 |
| slub | 160 | 630 | 155 | 126 |
| velvet | 113 | 411 | 181 | 116 |
| viscose | 260 | 1142 | 270 | 200 |
| wash_and_wear | 167 | 809 | 135 | 159 |

## Sources

| Shop | Photos | Crops |
|---|---:|---:|
| nishatlinen.com | 7002 | 9445 |
| www.beechtree.pk | 4103 | 3960 |
| www.bonanzasatrangi.com | 7003 | 8287 |
| www.edenrobe.com | 7001 | 11066 |
| www.gulahmedshop.com | 7000 | 8571 |

## Shops checked on 2026-12-16

Used only where robots.txt allows product pages and the terms don't forbid it.

- Used: www.gulahmedshop.com (robots allows products; terms page covers exchanges only)
- Used: nishatlinen.com (robots allows products; terms have no copying or scraping clause)
- Used: www.bonanzasatrangi.com (robots allows products; terms have no copying or scraping clause)
- Allowed but empty: www.mariab.pk (robots allows products and terms have no copying or scraping clause, but its product feed returned nothing in both runs)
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
