# CLI reference

The `summonmade` command orders custom hardware from the terminal and checks design files on your computer. This page lists every command; `summonmade <command> --help` shows the same text. Commands that call the API work with the browser sign-in (`summonmade login`) or an API key.

## Global flags

Every command takes these flags.

| Flag | What it does |
| --- | --- |
| `--json` | Print JSON for scripts and agents. |
| `--url <address>` | The API address; https://summonmade.com by default (or SUMMONMADE_API_URL). |
| `--api-key <key>` | Use this API key (or SUMMONMADE_API_KEY) instead of the saved sign-in. |
| `--agent <name>` | The name that order events show for changes (or SUMMONMADE_AGENT). |
| `--no-color` | Print without colors (or NO_COLOR). |
| `-q, --quiet` | Print no notes, only results. |
| `-h, --help` | Show help. |
| `-v, --version` | Show the version. |

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | The command is done, and every check passes. |
| `1` | A check fails, or the API refuses the request. |
| `2` | The command line is wrong: an unknown command, a missing value or a bad flag. |
| `3` | `orders wait` stopped at the timeout, and the factory has not priced the order yet. |

With `--json`, an error prints as `{"error": {"message", "status", "problem"}}` on standard output.

## Sign-in

### summonmade login

Sign in in the browser, or save an API key.

```sh
summonmade login
```

| Flag | What it does |
| --- | --- |
| `--api-key <key\|->` | Save an API key instead of the browser sign-in; - reads the key from standard input. |
| `--no-open` | Print the sign-in link without opening a browser. |
| `--url <address>` | The API address to keep, for example http://localhost:8787. |

### summonmade logout

Sign out: remove the saved sign-in and end the browser sign-in on the server.

```sh
summonmade logout
```

### summonmade whoami

Show the account and how the CLI signs in.

```sh
summonmade whoami
```

API: `getAccount`.

### summonmade signup

Make an account for an agent and save the API key. A person claims the account later.

```sh
summonmade signup
```

| Flag | What it does |
| --- | --- |
| `--name <name>` | Required. The agent's name, which order events show. |
| `--human-email <email>` | The person's email; Summonmade sends the claim code there. |

API: `agentSignUp`.

### summonmade claim

Email a person to claim this agent's account: a code, or a link to approve when the address has an account.

```sh
summonmade claim <email>
```

| Flag | What it does |
| --- | --- |
| `--data <json\|@file\|->` | The JSON body. |

API: `claimAccount`.

### summonmade claim verify

Send the six-digit code from the person's email. Then the account belongs to that person.

```sh
summonmade claim verify <code>
```

| Flag | What it does |
| --- | --- |
| `--data <json\|@file\|->` | The JSON body. |

API: `verifyClaim`.

### summonmade account

Read the account of the key or the session: the ID, and whether a person has claimed the account.

```sh
summonmade account
```

API: `getAccount`.

### summonmade account update

Turn the order emails of the account on or off.

```sh
summonmade account update
```

| Flag | What it does |
| --- | --- |
| `--order-emails <boolean>` | Required. True: the account's address gets an email at each step of an order. False: no order emails; sign-in codes still arrive. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `updateAccount`.

## Orders

### summonmade catalog

List the processes, their materials and finishes, and the delivery countries. No sign-in needed.

```sh
summonmade catalog
```

API: `getCatalog`.

### summonmade catalog options

List the choices of a process: the fields of an order part, the materials with their finishes, colors, layers and thicknesses, the factory's advanced board options or stencil sizes, and the rules of the factory's order form. No sign-in needed.

```sh
summonmade catalog options <process>
```

| Flag | What it does |
| --- | --- |
| `--layers <number>` | For pcb or pcb-assembly, give layers and material to list laminates and stackups. |
| `--thickness-mm <number>` | Board thickness for the laminate and stackup lists. |
| `--copper-oz <number>` | Outer copper weight for the laminate and stackup lists. |
| `--inner-copper-oz <number>` | Inner copper weight for the stackup list. |
| `--product-type <consumer\|aerospace\|medical>` | The use of the board: consumer (industrial and consumer electronics, standard), aerospace or medical. Aerospace and medical add inspections. |
| `--appearance-quality <ipc-class-2\|superb>` | The appearance standard: IPC Class 2 (standard) or superb quality. |
| `--electrical-test <full\|random\|none\|fixture>` | The electrical test. One-layer FR-4 defaults to none. Two-layer FR-4 defaults to full for samples and random for batches. Eligible FR-4 and HDI batches can use a dedicated fixture kept at the factory for 12 months. Aluminium and copper core also take random or none. |
| `--mask-color <green\|purple\|red\|yellow\|blue\|white\|black>` | The solder mask color (green is standard). A flex board takes yellow, black or white as the coverlay color; an aluminium or copper core board takes white or black. |
| `--min-via-hole-mm <number>` |  |
| `--edge-plating <true\|false>` | Whether to plate the board edges. |
| `--press-fit-holes <true\|false>` | Whether to add press-fit holes. |
| `--quantity <number>` | Board or panel quantity for the inspection report choices. The quote checks the final production count and size. |
| `--finish <string>` | Board finish for the laminate list. |
| `--inspection-report <json>` | Repeat this parameter for each Inspection Report choice from boardServices. |
| `--build-time <economy\|standard\|fast>` | Boards, CNC and 3D printing: the production time of the factory, economy (the slowest), standard (standard) or fast (the fastest). A faster production costs more. |
| `--material <string>` | 3D printing: a material of printMaterials; the answer then lists the finishing steps and inserts of each color of the material (printColors). CNC: a material of cncMaterials; the answer then lists the finishing steps and roughness choices of the material (cncSteps). Sheet metal: a material of sheetMaterials, with or without the thickness; the answer then lists the finishing steps of the material (sheetSteps). |

API: `getCatalogOptions`.

### summonmade catalog search

Search the factory catalog of mechanical and mechatronic parts: linear shafts, bearings, screws, profiles, pneumatics, motors, cables and more. Order a part with the process catalog-part and the part number as the material.

```sh
summonmade catalog search <query>
```

| Flag | What it does |
| --- | --- |
| `--page <number>` | The page of 20 results; the first page when not given. |

API: `searchCatalogParts`.

### summonmade catalog part

Look up a part number or a series code of the factory catalog. A part number gives the price for the quantity, the days to dispatch, the stock and whether an order can take the part. A series code gives the parameters and the templates of its part numbers.

```sh
summonmade catalog part <number>
```

| Flag | What it does |
| --- | --- |
| `--quantity <number>` | The pieces to price, from 1 to 1,000,000. Defaults to 1. |

API: `getCatalogPart`.

### summonmade catalog import

Make a draft order from a CSV list of catalog parts. Give each catalog part number and its quantity, then check the parts and submit the order for a quote.

```sh
summonmade catalog import
```

| Flag | What it does |
| --- | --- |
| `--title <string>` | Required. A short name for the order, as people call the product or the part. |
| `--ship-country <AT\|BE\|BG\|CY\|CZ\|DE\|DK\|EE\|ES\|FI\|FR\|GR\|HR\|HU\|IE\|IT\|LT\|LU\|LV\|MT\|NL\|PL\|PT\|RO\|SE\|SI\|SK\|US\|GB>` | Required. The ISO country code of the delivery address. |
| `--bom <string>` | Required. CSV text with the header number,quantity and up to 30 rows. Give a complete catalog part number and a piece count on each row. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `importCatalogBom`.

### summonmade catalog series

Narrow a mechanical part series by attribute names and parameter values.

```sh
summonmade catalog series <number>
```

| Flag | What it does |
| --- | --- |
| `--attributes <json>` | Series attribute names and English choices from the catalog. |
| `--parameters <json>` | Series parameter names and values from the catalog. |
| `--page <number>` | Page of up to 100 templates. Start at 1. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `filterCatalogSeries`.

### summonmade catalog layout

Check a PCB layout or modification brief and look up the design rate per pad.

```sh
summonmade catalog layout
```

| Flag | What it does |
| --- | --- |
| `--data <json\|@file\|->` | The JSON body. |

API: `prepareLayout`.

### summonmade components search

Search electronic parts by value, package, type or manufacturer part number. No sign-in needed.

```sh
summonmade components search <query>
```

| Flag | What it does |
| --- | --- |
| `--package <string>` |  |
| `--in-stock <true\|false>` |  |
| `--standard <true\|false>` | Limit results to the standard library. |
| `--page <number>` | Page of ten results. Start at 1. |

API: `searchElectronicParts`.

### summonmade components part

Look up stock and USD prices by manufacturer part number. No sign-in needed.

```sh
summonmade components part <mpn>
```

| Flag | What it does |
| --- | --- |
| `--manufacturer <string>` |  |
| `--package <string>` |  |

API: `getElectronicPart`.

### summonmade components bom

Check stock and estimate parts and setup fees in USD for basic PCB assembly.

```sh
summonmade components bom
```

| Flag | What it does |
| --- | --- |
| `--boards <number>` | Required. |
| `--lines <json>` | Required. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `checkBom`.

### summonmade components check

Check loose electronic parts by manufacturer part number and quantity.

```sh
summonmade components check
```

| Flag | What it does |
| --- | --- |
| `--ship-country <AT\|BE\|BG\|CY\|CZ\|DE\|DK\|EE\|ES\|FI\|FR\|GR\|HR\|HU\|IE\|IT\|LT\|LU\|LV\|MT\|NL\|PL\|PT\|RO\|SE\|SI\|SK\|US\|GB>` | Required. |
| `--page <number>` | Page of 25 distinct part numbers. Start at 1. |
| `--lines <json>` |  |
| `--table <string>` | Paste CSV or tab-separated text with MPN and Quantity headers instead of lines. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `checkLooseParts`.

### summonmade components alternatives

Find the factory’s suggested alternatives for a loose electronic part. Check ratings, pinout and package before substituting.

```sh
summonmade components alternatives <mpn>
```

| Flag | What it does |
| --- | --- |
| `--manufacturer <string>` |  |
| `--package <string>` |  |

API: `findPartAlternatives`.

### summonmade components consignment

Check whether the factory accepts your electronic parts for assembly.

```sh
summonmade components consignment <mpn>
```

| Flag | What it does |
| --- | --- |
| `--page <number>` |  |

API: `checkConsignment`.

### summonmade components global

Find global sourcing offers for assembly by exact manufacturer part number.

```sh
summonmade components global <mpn>
```

| Flag | What it does |
| --- | --- |
| `--page <number>` |  |

API: `searchGlobalParts`.

### summonmade components inquiry

Check a loose parts quote request and calculate the target parts subtotal. Nothing is sent to the factory.

```sh
summonmade components inquiry <mpn>
```

| Flag | What it does |
| --- | --- |
| `--manufacturer <string>` |  |
| `--package <string>` |  |
| `--quantity <number>` | Required. |
| `--packaging <standard\|cut-tape\|reel\|re-reel>` | Required. |
| `--customer-part-number <string>` |  |
| `--target-unit-usd <number>` | Required. |
| `--target-lead-days <number>` | Required. |
| `--ship-country <AT\|BE\|BG\|CY\|CZ\|DE\|DK\|EE\|ES\|FI\|FR\|GR\|HR\|HU\|IE\|IT\|LT\|LU\|LV\|MT\|NL\|PL\|PT\|RO\|SE\|SI\|SK\|US\|GB>` | Required. |
| `--purchase-order-number <string>` |  |
| `--comment <string>` |  |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `previewPartsInquiry`.

### summonmade components check-file

Check a loose parts BOM from a CSV, XLS or XLSX file.

```sh
summonmade components check-file <file>
```

| Flag | What it does |
| --- | --- |
| `--ship-country <code>` | Required. The ISO country code of the delivery address, such as DE, GB or US. |
| `--page <number>` | The page of the result. |

API: `checkLoosePartsFile`.

### summonmade orders list

List the orders in your account, the most recently changed first.

```sh
summonmade orders list
```

| Flag | What it does |
| --- | --- |
| `--status <draft\|quoting\|quoted\|paid\|in_production\|shipped\|delivered\|cancelled>` | Only the orders with this status. |

API: `listOrders`.

### summonmade orders create

Start an order as a draft. Then upload the files and submit the order for a quote.

```sh
summonmade orders create
```

| Flag | What it does |
| --- | --- |
| `--title <string>` | Required. A short name for the order, as people call the product or the part. |
| `--process <pcb\|pcb-assembly\|3d-print\|cnc\|sheet-metal\|stencil\|flex-heater\|catalog-part>` | How the part is made, for an order of one part. An order of several parts gives parts instead. |
| `--material <string>` | The material, for example "FR-4", "PLA (FDM)" or "Aluminium 6061". GET /api/v1/catalog lists the materials that get an automatic quote. For a catalog part (process catalog-part): the part number, for example "BAGB-M1G1-B-B-N-D6-L100-M3-N3"; GET /api/v1/catalog/parts finds it. |
| `--finish <string>` | The surface finish, for example "ENIG" or "Anodized". Empty for the standard finish of the process. |
| `--quantity <number>` | The number of pieces. Up to 1,000,000 catalog parts, 100,000 printed parts, 99,999 sheet metal parts, 70,000 bare boards or 10,000 other parts. For bare board panels, count panels. For assembly, count individual boards. |
| `--board <json>` | For an order of one circuit board: how the board is made, such as the mask color, thickness, copper, via covering and special options. |
| `--stencil <json>` | For an order of one stencil: how the stencil is made. |
| `--options <json>` | Options of the process besides the material and the finish. GET /api/v1/catalog/options lists the choices of each process. |
| `--parts <json>` | Parts can use different processes and ship in separate parcels. Give either parts or the process, material and quantity of a single part. |
| `--ship-country <AT\|BE\|BG\|CY\|CZ\|DE\|DK\|EE\|ES\|FI\|FR\|GR\|HR\|HU\|IE\|IT\|LT\|LU\|LV\|MT\|NL\|PL\|PT\|RO\|SE\|SI\|SK\|US\|GB>` | Required. The ISO country code of the delivery address. |
| `--notes <string>` | Anything else the maker should know: color, tolerances, threads. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `createOrder`.

### summonmade orders get

Read an order with the assembly guide and every event of the order.

```sh
summonmade orders get <order>
```

API: `getOrder`.

### summonmade orders update

Change the details of an order before payment: name, process, material, finish, quantity, country, notes.

```sh
summonmade orders update <order>
```

| Flag | What it does |
| --- | --- |
| `--title <string>` | Required. A short name for the order, as people call the product or the part. |
| `--process <pcb\|pcb-assembly\|3d-print\|cnc\|sheet-metal\|stencil\|flex-heater\|catalog-part>` | How the part is made, for an order of one part. An order of several parts gives parts instead. |
| `--material <string>` | The material, for example "FR-4", "PLA (FDM)" or "Aluminium 6061". GET /api/v1/catalog lists the materials that get an automatic quote. For a catalog part (process catalog-part): the part number, for example "BAGB-M1G1-B-B-N-D6-L100-M3-N3"; GET /api/v1/catalog/parts finds it. |
| `--finish <string>` | The surface finish, for example "ENIG" or "Anodized". Empty for the standard finish of the process. |
| `--quantity <number>` | The number of pieces. Up to 1,000,000 catalog parts, 100,000 printed parts, 99,999 sheet metal parts, 70,000 bare boards or 10,000 other parts. For bare board panels, count panels. For assembly, count individual boards. |
| `--board <json>` | For an order of one circuit board: how the board is made, such as the mask color, thickness, copper, via covering and special options. |
| `--stencil <json>` | For an order of one stencil: how the stencil is made. |
| `--options <json>` | Options of the process besides the material and the finish. GET /api/v1/catalog/options lists the choices of each process. |
| `--parts <json>` | Parts can use different processes and ship in separate parcels. Give either parts or the process, material and quantity of a single part. |
| `--ship-country <AT\|BE\|BG\|CY\|CZ\|DE\|DK\|EE\|ES\|FI\|FR\|GR\|HR\|HU\|IE\|IT\|LT\|LU\|LV\|MT\|NL\|PL\|PT\|RO\|SE\|SI\|SK\|US\|GB>` | Required. The ISO country code of the delivery address. |
| `--notes <string>` | Anything else the maker should know: color, tolerances, threads. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `updateOrder`.

### summonmade orders submit

Send a draft order with the files to the quote.

```sh
summonmade orders submit <order>
```

API: `submitOrder`.

### summonmade orders cancel

Cancel an order before production starts.

```sh
summonmade orders cancel <order>
```

API: `cancelOrder`.

### summonmade orders review

Answer a factory question, confirm a production file or accept a revised total.

```sh
summonmade orders review <order>
```

| Flag | What it does |
| --- | --- |
| `--data <json\|@file\|->` | The JSON body. |

API: `answerReview`.

### summonmade orders reorder

Copy a delivered order into a draft.

```sh
summonmade orders reorder <order>
```

API: `reorderOrder`.

### summonmade orders message

Write a message on an order: a question, or the answer to a question from Summonmade.

```sh
summonmade orders message <order> <text>
```

| Flag | What it does |
| --- | --- |
| `--data <json\|@file\|->` | The JSON body. |

API: `postMessage`.

### summonmade guide get

Read the assembly guide of an order.

```sh
summonmade guide get <order>
```

API: `getInstructions`.

### summonmade guide set

Write the assembly guide of an order from a Markdown file (@guide.md, or - for standard input).

```sh
summonmade guide set <order> <@file.md>
```

| Flag | What it does |
| --- | --- |
| `--data <json\|@file\|->` | The JSON body. |

API: `setInstructions`.

### summonmade orders wait

Wait while the factory reads the files and prices the order, then show the order.

```sh
summonmade orders wait <order>
```

| Flag | What it does |
| --- | --- |
| `--timeout <seconds>` | How long to wait; 600 by default. |

API: `getOrder`.

### summonmade quote

Show the quote of an order: what the factory makes, every line and the total.

```sh
summonmade quote <order>
```

API: `getOrder`.

### summonmade pay

Accept the quote and get the secure payment page of an order.

```sh
summonmade pay <order>
```

| Flag | What it does |
| --- | --- |
| `--total <cents>` | The quoted total in US cents that the person accepted. Without it, the CLI shows the quote and asks. |
| `-y, --yes` | Accept the quoted total without a question. |
| `--open` | Open the payment page in the browser. |

API: `payOrder`, `getOrder`.

### summonmade files upload

Upload design files to a draft order; each file gets the automatic check.

```sh
summonmade files upload <order> <file...>
```

| Flag | What it does |
| --- | --- |
| `--part <key>` | The part of the order that the files belong to, such as p1. |
| `--as <name>` | The file name in the order, for one file. |

API: `uploadFile`.

### summonmade files download

Download a file of an order.

```sh
summonmade files download <order> <file>
```

| Flag | What it does |
| --- | --- |
| `-o, --out <file>` | Where to save the file. |

API: `downloadFile`.

### summonmade files delete

Remove a file from a draft order.

```sh
summonmade files delete <order> <file>
```

API: `deleteFile`.

## Designs

### summonmade designs list

List the designs in your account, the most recently changed first.

```sh
summonmade designs list
```

API: `listDesigns`.

### summonmade designs create

Start a design: one product, such as a mug or a lamp. Then add the parts.

```sh
summonmade designs create
```

| Flag | What it does |
| --- | --- |
| `--title <string>` | Required. The product's name, such as Steel mug or Phone stand. |
| `--description <string>` | What the product is and does, in a few sentences. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `createDesign`.

### summonmade designs get

Read a design: its parts with their scripts and meshes, the checks, the assembly guide, the activity and the orders.

```sh
summonmade designs get <design>
```

API: `getDesign`.

### summonmade designs update

Change the title, the description or the assembly guide of a design.

```sh
summonmade designs update <design>
```

| Flag | What it does |
| --- | --- |
| `--title <string>` | The new title of the design. |
| `--description <string>` | The new description of the design; an empty text removes it. |
| `--guide <string>` | The assembly guide in Markdown, with one ## heading per step. An empty guide removes it. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `updateDesign`.

### summonmade designs delete

Delete a design with the parts and the history. Orders made from the design stay.

```sh
summonmade designs delete <design>
```

API: `deleteDesign`.

### summonmade designs undo

Take back the last change of a design.

```sh
summonmade designs undo <design>
```

API: `undoDesign`.

### summonmade designs redo

Make again the last change that undo took back.

```sh
summonmade designs redo <design>
```

API: `redoDesign`.

### summonmade designs order

Order the parts of a design: one order with every part and its files, submitted for one quote, one payment and one delivery address.

```sh
summonmade designs order <design>
```

| Flag | What it does |
| --- | --- |
| `--ship-country <AT\|BE\|BG\|CY\|CZ\|DE\|DK\|EE\|ES\|FI\|FR\|GR\|HR\|HU\|IE\|IT\|LT\|LU\|LV\|MT\|NL\|PL\|PT\|RO\|SE\|SI\|SK\|US\|GB>` | Required. The ISO country code of the delivery address. |
| `--quantity <number>` | How many products to make. Each part's quantity is multiplied by it. Without it, 1. |
| `--parts <json>` | Only these parts. Without it, every part. |
| `--notes <string>` | Anything else the maker should know, added to the order. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `orderDesign`.

### summonmade designs picture

Get a picture of the assembled design, 640 × 640 PNG, in the isometric view of the Summonmade drawings.

```sh
summonmade designs picture <design>
```

| Flag | What it does |
| --- | --- |
| `-o, --out <file>` | Where to save the file. |
| `--theme <light\|dark>` | The page color behind the picture. Without it, light. |

API: `getDesignPicture`.

### summonmade parts set

Make or change a part: its script, process, material, finish, quantity, color and place in the product.

```sh
summonmade parts set <design> <part>
```

| Flag | What it does |
| --- | --- |
| `--name <string>` | The part's name, as people call it. Without it, the part ID. |
| `--process <pcb\|pcb-assembly\|3d-print\|cnc\|sheet-metal>` | How the part is made. A new part needs it. |
| `--material <string>` | The material, such as "PLA (FDM)", "Stainless steel 304" or "Aluminium 5052, 2 mm". GET /api/v1/catalog lists the materials with an automatic price. A new part needs it. |
| `--finish <string>` | The surface finish; empty for the standard finish of the process. |
| `--quantity <number>` | Pieces per product. Without it, 1. |
| `--color <string>` | A display color such as "#c3c7cc"; empty for the color of the material. |
| `--position <json>` | Where the part sits in the assembled product: [x, y, z] in millimeters. Without it, [0, 0, 0]. |
| `--rotation <json>` | The rotation [x, y, z] in degrees, about x first, then y, then z. Without it, [0, 0, 0]. |
| `--code <string>` | The script that makes the part with the modeling API. A new part needs a script; without a script, the part keeps the current geometry. |
| `--label <string>` | A few words for the design's history, such as Add a handle. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `setPart`.

### summonmade parts remove

Remove a part from a design. Undo brings the part back.

```sh
summonmade parts remove <design> <part>
```

API: `removePart`.

### summonmade parts mesh

Download the mesh of a part as binary STL, in millimeters, in the part's own coordinates.

```sh
summonmade parts mesh <design> <part>
```

| Flag | What it does |
| --- | --- |
| `-o, --out <file>` | Where to save the file. |
| `--v <number>` | The mesh version, from the part's mesh.version. |

API: `getPartMesh`.

### summonmade parts picture

Get a picture of one part, 640 × 640 PNG, in the isometric view of the Summonmade drawings.

```sh
summonmade parts picture <design> <part>
```

| Flag | What it does |
| --- | --- |
| `-o, --out <file>` | Where to save the file. |
| `--theme <light\|dark>` | The page color behind the picture. Without it, light. |

API: `getPartPicture`.

### summonmade boards set

Make or change the circuit board of a part: from tscircuit code, from a KiCad project, or new options and a new place.

```sh
summonmade boards set <design> <part>
```

| Flag | What it does |
| --- | --- |
| `--kicad <folder\|file.kicad_pcb>` | Import a KiCad project: the board, with the schematic and the project file next to the board. |
| `--name <string>` | The part's name, such as Main board. Without it, the part ID. |
| `--process <pcb\|pcb-assembly>` | pcb-assembly: the factory solders the parts on. pcb: the bare board. Without it, pcb-assembly for a board with parts. |
| `--material <string>` | The board material. Without it, "FR-4". |
| `--quantity <number>` | Boards per product. Without it, 1. |
| `--position <json>` | Where the board sits in the assembled product: [x, y, z] in millimeters. The board's center is at its own x 0, y 0, and its bottom side at z 0. |
| `--rotation <json>` | The rotation [x, y, z] in degrees, about x first, then y, then z. |
| `--code <string>` | tscircuit code (TSX) that exports the board: export default () => (<board width="30mm" height="20mm">…</board>). Summonmade compiles the code; the code replaces the board and every edit. |
| `--options <json>` | The board options to change: mask color, silkscreen, surface finish, thickness and copper weight. |
| `--label <string>` | A few words for the design's history, such as Add the LED board. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `setBoard`.

### summonmade boards get

Download the board of a part: the Circuit JSON, the options and the numbered findings of the checks.

```sh
summonmade boards get <design> <part>
```

| Flag | What it does |
| --- | --- |
| `--v <number>` | The board version, from the part's board.version. |

API: `getBoard`.

### summonmade boards edit

Edit the circuit board of a part: move or turn parts, add traces from pad to pad, autoroute, remove traces, change the options.

```sh
summonmade boards edit <design> <part>
```

| Flag | What it does |
| --- | --- |
| `--circuit-json <json>` | The board after an edit in the board editor of the designer, as Circuit JSON. It replaces the board before the edits run. |
| `--edits <json>` | The edits, in order. Each call is one step of the history. |
| `--options <json>` | The board options to change: mask color, silkscreen, surface finish, thickness and copper weight. |
| `--label <string>` | A few words for the design's history, such as Route the LED board. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `editBoard`.

### summonmade boards check

Read the numbered findings of a board's checks against the factory profile.

```sh
summonmade boards check <design> <part>
```

API: `checkBoard`.

### summonmade boards look

Get the look image of a board: a PNG of the board from the top with a numbered square at each finding, and the list of findings.

```sh
summonmade boards look <design> <part>
```

| Flag | What it does |
| --- | --- |
| `-o, --out <file>` | Where to save the file. |
| `--theme <light\|dark>` | The page color behind the board. Without it, light. |

API: `getBoardLook`.

## Keys and webhooks

### summonmade keys list

List the API keys of your account.

```sh
summonmade keys list
```

API: `listApiKeys`.

### summonmade keys create

Make an API key for a script or an agent. The key shows only once.

```sh
summonmade keys create <name>
```

| Flag | What it does |
| --- | --- |
| `--data <json\|@file\|->` | The JSON body. |

API: `createApiKey`.

### summonmade keys delete

Delete an API key. It stops working at once.

```sh
summonmade keys delete <key>
```

API: `deleteApiKey`.

### summonmade webhooks list

List the webhooks of your account.

```sh
summonmade webhooks list
```

API: `listWebhooks`.

### summonmade webhooks create

Add a webhook: Summonmade posts every change of your orders to its address. The secret shows only once.

```sh
summonmade webhooks create <url>
```

| Flag | What it does |
| --- | --- |
| `--description <string>` | What the webhook is for. |
| `--data <json\|@file\|->` | The JSON body; the flags above change single fields. |

API: `createWebhook`.

### summonmade webhooks delete

Delete a webhook. Deliveries to it stop at once.

```sh
summonmade webhooks delete <webhook>
```

API: `deleteWebhook`.

## Local

### summonmade check

Check design files against the standard factory profile: STL, OBJ, textured ZIP, PNG, JPEG, 3MF, STEP, DWG, DXF, Gerber ZIP, ZIP and RAR archives, BOM and placement files (CSV, TSV, XLS, XLSX), PDF. A folder checks every design file in the folder.

```sh
summonmade check <file|folder...>
```

| Flag | What it does |
| --- | --- |
| `--process <id>` | Check model sizes for cnc, sheet-metal or 3d-print. |
| `--material <name>` | Check the sheet thickness or print dimensions and color for this material. |

### summonmade files list

List the design files in a folder: meshes, STEP, DWG, DXF, Gerber, BOM, KiCad and board files.

```sh
summonmade files list [folder]
```

### summonmade profile

Show the rules of the standard factory profile. Words filter the rules by id or title.

```sh
summonmade profile [words...]
```

| Flag | What it does |
| --- | --- |
| `--process <id>` | Only the rules of one process: pcb, pcb-assembly, 3d-print, cnc, sheet-metal. |

### summonmade board check

Check a board against the standard factory profile: a KiCad .kicad_pcb, a .board.json or Circuit JSON.

```sh
summonmade board check <board>
```

### summonmade board export

Write the files of a board: Gerber and drill files (and a zip), BOM, pick and place, KiCad files.

```sh
summonmade board export <board>
```

| Flag | What it does |
| --- | --- |
| `--out <folder>` | The folder for the files; <board>-files next to the board by default. |

### summonmade kicad erc

Run the electrical rule check of KiCad on a schematic (needs KiCad 8 or newer).

```sh
summonmade kicad erc <file.kicad_sch>
```

### summonmade kicad drc

Run the design rule check of KiCad on a board, with schematic parity (needs KiCad 8 or newer). A KiCad release with the zone refill option refills the zones first.

```sh
summonmade kicad drc <file.kicad_pcb>
```

### summonmade kicad rules

Write a KiCad custom design rules file (.kicad_dru) with the limits of the standard factory profile for the copper layers, copper and thickness of a board. The design rule check of KiCad then tests the factory limits.

```sh
summonmade kicad rules <file.kicad_pcb>
```

| Flag | What it does |
| --- | --- |
| `--out <file>` | The rules file; <board>.kicad_dru next to the board by default, which KiCad reads. |
| `--force` | Replace a rules file that the Workbench did not write. |

## Agents

### summonmade mcp

Start the local MCP server on standard input and output, for Claude Code, Codex, Cursor and other agents.

```sh
summonmade mcp
```

## API

### summonmade api

Send any request to the API and print the answer.

```sh
summonmade api <method> <path>
```

| Flag | What it does |
| --- | --- |
| `--data <json\|@file\|->` | A JSON body. |
| `--file <path>` | A file as the body (for uploads). |
| `--query <name=value>` | A query parameter; repeat the flag for more. |
| `-o, --out <file>` | Save a file answer. |

### summonmade operations

List the operations of the API and the command of each.

```sh
summonmade operations
```
