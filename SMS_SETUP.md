# Phone OTP SMS setup

The profile phone verification flow uses the BulkSMSBD single SMS API. Create and verify a BulkSMSBD account, then copy an active API key and sender ID from its dashboard. Keep these values on the backend only:

```env
BULKSMSBD_API_KEY=your_api_key
BULKSMSBD_SENDER_ID=your_approved_sender_id
```

Restart the backend after updating `backend/.env`. The account needs an active balance and an approved sender ID. SMS delivery depends on the provider account, sender approval, and carrier routing.
