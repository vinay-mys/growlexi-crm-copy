# Meerkats automations that feed this app

## Reply reviews push (`reply-reviews-push.flow.json`)

Sends the last 2 days of `fct_reply_sent_copy` (each Master Inbox reply with the
Instantly or EmailBison email it answered) to `POST /api/v1/external/reply-reviews`.
The app upserts by message id and reviews new replies every 2 minutes.

- Project: Growlexi (`059b1b06-755a-4d34-a4cb-f33c59ef18b6`)
- Schedule: hourly, `0 * * * *` IST (a run is cheap; overlap is harmless)
- Key: a `crm_live_` key with `write` scope from Admin → API keys, stored in Meerkats
  as a credential and mapped to `{CRM_KEY}`. Never put the raw key in the flow.
- Limit: 500 rows a run (the endpoint's max). Daily volume is about 50–350 replies.

Steps to save it: `validate_flow` → `automation_test_flow` (dry run) →
`automation_create` with `schedule_cron: "0 * * * *"`.
