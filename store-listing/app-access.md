# App access for Google reviewers

Play Console > Policy > App content > App access: choose **"All or some functionality is restricted"** and add one set of instructions.

The first medicine check works without an account. Saving to a cabinet, reminders and adding family need sign-in by email code. Google reviewers cannot receive our emails, so there is a reviewer login that needs no email.

## Instructions to paste

- Name: Reviewer login
- Username / email: `<reviewer email>` (the `reviewer-email` secret in Key Vault)
- Password / code: the 6-digit code stored in Key Vault (see below). Paste the digits here.
- Other information:

```
1. Open Kabinet. Choose English, tap Continue, tap Not now, then Snap a medicine (or Not now to reach the home screen).
2. To sign in: go to Family > Settings > Sign in, or tap Add to cabinet on any result.
3. Enter the reviewer email and tap Send code. No email is sent for this address.
4. Enter the 6-digit code above. It never expires and works only for this address.
5. On the consent screen tick the box and tap I agree to see the health profile features.
Medicine photos: any medicine pack works. You can also tap "Type the NAFDAC number instead" and enter B4-4561.
```

## How the reviewer login works

- The fixed address and code live in Key Vault (`reviewer-email`, `reviewer-otp-code`). They are not in the app or the repo.
- The code only works for that one address. Every other address gets a real random code by email.
- Every reviewer code request and sign-in is written to the audit log (`reviewer_otp_start`, `reviewer_login`), visible in admin.
- A reviewer phone number (`reviewer-phone`, +2348000000000) is also set for when SMS sign-in is turned on.

Get the code:

```bash
az keyvault secret show --vault-name "$KEY_VAULT_NAME" -n reviewer-otp-code --query value -o tsv
```

To rotate it, set a new 6-digit value with `az keyvault secret set` and update Play Console. The API reads the new value within 10 minutes.
