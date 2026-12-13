# Usage and plans

Every project starts free with 1,000 wallet transactions a month. The Usage page shows what has been counted, and the Plan page shows what you have.

```text
Free: 1,000 a month. Pro: $29 a month, 1,000 included, then $0.005 each.
```

Payments are not live yet. The upgrade button is marked "Payments not live".

## What you'll build

A clear picture of this month's use, and a plan that matches it.

## Before you start

A project that has made at least one wallet transaction ([Projects and keys](projects-and-keys.md)).

## Steps

1. Open **Usage** to see this month and earlier months.
2. Open **Plan** to see Free and Pro side by side, and the status of your plan.
3. When Pro is live, choose **Upgrade to Pro**. You pick a currency and get a checkout address.

## Test it

Make a wallet transaction and refresh Usage. The count goes up by one. Making a wallet, recovering one and failed attempts are not counted.

## Behind the scenes

Your server reports usage in small signed batches. If the wallet service is down, usage waits and is sent later. A send is never held up for the service. If you pass the free limit, new sends from that project wait for next month, with the error `quota_reached`. Everything else carries on.

## Next steps

- [Plans](plans.md): what each plan includes.
- [Pay network fees for users](pay-network-fees.md): a Pro feature.
- [The wallet service](wallet-service/README.md): the full details.
