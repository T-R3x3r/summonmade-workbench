# MCP server

`summonmade mcp` starts a Model Context Protocol server on standard input and output. Agents such as Claude Code, Codex and Cursor start the server and call the tools below. The setup for each agent is in the [README](../README.md#use-with-ai-agents).

## Local tools

These tools work on files on your computer and need no account.

| Tool | What it does |
| --- | --- |
| `list_design_files` | Lists the design files in a folder and its subfolders: meshes (STL, OBJ, textured ZIP, 3MF), PNG, JPEG, STEP, DWG, DXF, ZIP and RAR archives, BOM and placement files (CSV, TSV, XLS, XLSX), PDF, KiCad and board files. |
| `check_files` | Checks files on this computer against the standard factory profile, with the same checks that an upload to an order gets: closed meshes and size limits, STEP units and parts, DWG headers, DXF outlines, Gerber layers and drills, BOM and placement columns. A folder checks every design file in the folder. |
| `profile_rules` | Shows the manufacturing rules of the standard factory profile, such as the minimum track width of a board or the largest 3D print. Words filter the rules by id or title. |
| `check_board_file` | Checks a circuit board file (KiCad .kicad_pcb, .board.json or Circuit JSON) against the standard factory profile: clearances, track widths, drills, copper to the edge, silkscreen and more. |
| `export_board_file` | Writes the manufacturing files of a board: Gerber and drill files with a Gerber zip, the BOM, the pick and place file and KiCad files. |
| `kicad_erc` | Runs the electrical rule check of KiCad on a schematic (.kicad_sch). Needs KiCad 8 or newer. |
| `kicad_rules` | Writes a KiCad custom design rules file (.kicad_dru) with the limits of the standard factory profile for the copper layers, copper and thickness of a .kicad_pcb board, next to the board by default. The design rule check of KiCad (kicad_drc) then tests the factory limits. A rules file that the Workbench did not write stays unless force is true. |
| `kicad_drc` | Runs the design rule check of KiCad on a board (.kicad_pcb), with schematic parity. Needs KiCad 8 or newer; a KiCad release with the zone refill option refills the zones first. |

## Platform tools

One tool for each operation of the summonmade.com API. They use the sign-in of the CLI (`summonmade login`) or the `SUMMONMADE_API_KEY` environment variable. `upload_file` reads the file from a path on your computer; tools that answer with a file save the file to `saveTo` or return a picture.

| Tool | What it does |
| --- | --- |
| `agent_sign_up` | Create an agent account and save the sign-in on this computer. |
| `get_account` | Read the account of the key or the session: the ID, and whether a person has claimed the account. |
| `update_account` | Turn the order emails of the account on or off. |
| `claim_account` | Email a person to claim this agent's account: a code, or a link to approve when the address has an account. |
| `verify_claim` | Send the six-digit code from the person's email. Then the account belongs to that person. |
| `list_api_keys` | List the API keys of your account. |
| `create_api_key` | Create an API key and save the key in a private file. Move the key to a secret store and delete the file. |
| `delete_api_key` | Delete an API key. It stops working at once. |
| `get_catalog` | List the processes, their materials and finishes, and the delivery countries. No sign-in needed. |
| `get_catalog_options` | List the choices of a process: the fields of an order part, the materials with their finishes, colors, layers and thicknesses, the factory's advanced board options or stencil sizes, and the rules of the factory's order form. No sign-in needed. |
| `search_catalog_parts` | Search the factory catalog of mechanical and mechatronic parts: linear shafts, bearings, screws, profiles, pneumatics, motors, cables and more. Order a part with the process catalog-part and the part number as the material. |
| `get_catalog_part` | Look up a part number or a series code of the factory catalog. A part number gives the price for the quantity, the days to dispatch, the stock and whether an order can take the part. A series code gives the parameters and the templates of its part numbers. |
| `import_catalog_bom` | Make a draft order from a CSV list of catalog parts. Give each catalog part number and its quantity, then check the parts and submit the order for a quote. |
| `list_orders` | List the orders in your account, the most recently changed first. |
| `create_order` | Start an order as a draft. Then upload the files and submit the order for a quote. |
| `get_order` | Read an order with the assembly guide and every event of the order. |
| `update_order` | Change the details of an order before payment: name, process, material, finish, quantity, country, notes. |
| `upload_file` | Add a design file to a draft order, or replace the file with the same name. Summonmade checks the file at once. |
| `download_file` | Download a file of an order. |
| `delete_file` | Remove a file from a draft order. |
| `submit_order` | Send a draft order with the files to the quote. |
| `pay_order` | Confirm a quoted order and get the secure payment page. |
| `cancel_order` | Cancel an order before production starts. |
| `post_message` | Write a message on an order: a question, or the answer to a question from Summonmade. |
| `get_instructions` | Read the assembly guide of an order. |
| `set_instructions` | Write the assembly guide of an order, in Markdown. An empty guide removes it. |
| `search_electronic_parts` | Search electronic parts by value, package, type or manufacturer part number. No sign-in needed. |
| `get_electronic_part` | Look up stock and USD prices by manufacturer part number. No sign-in needed. |
| `check_bom` | Check stock and estimate parts and setup fees in USD for basic PCB assembly. |
| `prepare_layout` | Check a PCB layout or modification brief and look up the design rate per pad. |
| `filter_catalog_series` | Narrow a mechanical part series by attribute names and parameter values. |
| `preview_parts_inquiry` | Check a loose parts quote request and calculate the target parts subtotal. Nothing is sent to the factory. |
| `find_part_alternatives` | Find the factory’s suggested alternatives for a loose electronic part. Check ratings, pinout and package before substituting. |
| `check_consignment` | Check whether the factory accepts your electronic parts for assembly. |
| `check_loose_parts` | Check loose electronic parts by manufacturer part number and quantity. |
| `check_loose_parts_file` | Check a loose parts BOM from CSV, XLS or XLSX. |
| `search_global_parts` | Find global sourcing offers for assembly by exact manufacturer part number. |
| `answer_review` | Answer a factory question, confirm a production file or accept a revised total. |
| `reorder_order` | Copy a delivered order into a draft. |
| `list_designs` | List the designs in your account, the most recently changed first. |
| `create_design` | Start a design: one product, such as a mug or a lamp. Then add the parts. |
| `get_design` | Read a design: its parts with their scripts and meshes, the checks, the assembly guide, the activity and the orders. |
| `update_design` | Change the title, the description or the assembly guide of a design. |
| `delete_design` | Delete a design with the parts and the history. Orders made from the design stay. |
| `set_part` | Make or change a part: its script, process, material, finish, quantity, color and place in the product. |
| `remove_part` | Remove a part from a design. Undo brings the part back. |
| `undo_design` | Take back the last change of a design. |
| `redo_design` | Make again the last change that undo took back. |
| `order_design` | Order the parts of a design: one order with every part and its files, submitted for one quote, one payment and one delivery address. |
| `get_part_mesh` | Download the mesh of a part as binary STL, in millimeters, in the part's own coordinates. |
| `get_part_picture` | Get a picture of one part, 640 × 640 PNG, in the isometric view of the Summonmade drawings. |
| `get_design_picture` | Get a picture of the assembled design, 640 × 640 PNG, in the isometric view of the Summonmade drawings. |
| `set_board` | Make or change the circuit board of a part: from tscircuit code, from a KiCad project, or new options and a new place. |
| `get_board` | Download the board of a part: the Circuit JSON, the options and the numbered findings of the checks. |
| `edit_board` | Edit the circuit board of a part: move or turn parts, add traces from pad to pad, autoroute, remove traces, change the options. |
| `check_board` | Read the numbered findings of a board's checks against the factory profile. |
| `get_board_look` | Get the look image of a board: a PNG of the board from the top with a numbered square at each finding, and the list of findings. |
| `list_webhooks` | List the webhooks of your account. |
| `create_webhook` | Create a webhook and save the signing secret in a private file. Move the secret to a secret store and delete the file. |
| `delete_webhook` | Delete a webhook. Deliveries to it stop at once. |
