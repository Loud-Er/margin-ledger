# Margin Ledger

Find the customers who cost you more in AI model calls than they pay.

**Use it:** https://gthamsrim1.github.io/margin-ledger/

One HTML file. No install, no account, no backend. Your CSVs are read in your browser and are not uploaded: a Content-Security-Policy in the page blocks its network requests. To check, load the page, turn off Wi-Fi, then drop your files.

## Audit two CSVs

1. **Model usage**: Helicone, LiteLLM or any CSV with a customer ID and a cost (or input and output token counts).
2. **Payments**: a Stripe export or any CSV with a customer ID and an amount paid.

Columns are detected automatically, and you can change them. No files handy? Click **Load 10-user demo**, or use the ones in [`samples/`](samples).

You get money in, total AI bill, what is left, losing accounts, how concentrated the bill is, a what-if simulator (cost cap, bill cut, price rise) and a report CSV. **Blur IDs & $** hides them for screenshots.

There is also a break-even calculator for flat-price plans.

## Before you trust the numbers

- Export **the same date range** from both sources. The tool does not filter by date.
- AI cost is assumed to be in USD. No currency conversion is done.
- Failed, unpaid and refunded payments are left out; partial refunds are subtracted.
- Processor fees, tax and other costs are not included.

## Develop

```sh
node test_math.mjs
```
