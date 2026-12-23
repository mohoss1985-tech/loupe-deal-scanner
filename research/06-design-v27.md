# Design critique and decisions, v2.7

Direction: one photo, one sheet, one dock. The photo is the evidence, price tags hang on the pieces, and brass means only "act here" or "look here".

User and moment: one hand, glare, the seller waiting. The question is "what is it, what is it worth, what do I pay", in seconds.

## Ranked problems in v2.6 and what v2.7 does

| # | Problem | Decision |
|---|---|---|
| 1 | The result was said twice: a card on top of the photo and the sheet below. The photo was a thin strip. | The card is gone. One sheet carries scanning, verdict, price and errors. The photo gets the free space, framed on the piece. |
| 2 | Several pieces needed a mode chosen before the photo, and showed guesses with no source. | One shutter. Two or more pieces open a group, one piece opens the normal result. Wrong count? "Read the photo as one" or "Several pieces in this photo?" corrects it afterwards. |
| 3 | Save and "Scan another" sat at the end of a very long page. | A bar that never leaves: share, save, and the next step (New photo, or All 8 pieces). |
| 4 | "Condition" was cut ("Goo...", "Very..."). | Nothing is cut in the sheet. The short grade shows first, the full wording is in its section. |
| 5 | Coin title repeated country and year. "Germany, Federal Republic of". | The subtitle leaves out what the title says. "Federal Republic of Germany". |
| 6 | Dense source text. | The basis and the source link sit right under the figure. Listings, used and left-out counts, conversion and date follow in the detail. |
| 7 | Long plain lists of facts. | Folding sections whose right side already answers ("Movement, Seiko 7009"). Facts are a two-column grid. Warnings stay open. |
| 8 | "Price by grade" header wrapped badly. | Title with your grade's price, a clean table, source below. |
| 9 | The main button was wine on near-black and looked disabled. | Brass on dark, wine on light. |
| 10 | Brass lines around everything. | Neutral edges. Brass is kept for the shutter, the brackets, priced tags, links and the main action. |
| 11 | The collection total hid unpriced pieces. Names were cut. | "Resale value of the 4 priced pieces", "1 without a price". Names wrap. |
| 12 | Small grey text (12 to 13 px). | Body 16 px, supporting text 15 px, a few labels 14 px. |
| 13 | Dashed frames of passed checks covered the photo. | A frame shows only when a check needs a look or is tapped. |

## The group

- **Boxes and tags.** The whole box is the button, at least 44 px. Every piece always shows its number. The price joins it where there is room, highest value first; if a price would cover a number, the price folds.
- **States do not rely on colour.** Priced: figure. Not sure: dashed and "?". Not read: dashed. Failed: "!".
- **List.** Rows fill in place in number order, so nothing moves under a finger. When all is in, the list sorts by value once. Pieces without a price come last and are counted in the header.
- **Asking price per row.** "Next" on the keyboard jumps to the next one. The verdict shows in the row and on the tag.
- **Tap a box** to find its row, tap again to open it. The way back keeps scroll, prices and selection.
- **An asking price typed before the photo** is never spread over the group silently. Loupe asks whether it is the price of each piece.
- **No total and no "best piece".** Nothing sourced supports either.

## Choices to confirm

- In Auto the result stays dark with the camera. It turns light only when Light is chosen in Settings, which is easier to read in sun.
- The price tag drawn on a single result's photo is gone, because the sheet says it with its source.
