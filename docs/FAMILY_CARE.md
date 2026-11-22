# Family Care

A family links up to 6 people across households so caregivers can look after them. It is free at launch (entitlement `family_care`, source `launch_free`). Everything here is enforced on the API in `api/src/services/family.ts`; the app only shows what the API returns.

## Limits

- Up to 6 people per family, dependants included.
- One account can be in up to 2 families.
- Invite links last 7 days and work once.

## Roles

| Role | Who | Has an account |
|---|---|---|
| Owner | Made the family. Exactly one per family. | Yes |
| Caregiver | Looks after others. | Yes |
| Member | An adult who shares some things with the family. | Yes |
| Dependant | A child under 18, or anyone without a phone. Managed by the owner and caregivers. | No |

## Permissions

"Shared" means the person turned that item on for this family. Each adult chooses per item: `cabinet`, `doses`, `alerts`, `diary`, `health`, `readings`, and `act` (others may snap, add packs and mark doses for them). Nothing is shared by default. Dependants share everything with the owner and caregivers.

| Action | Owner | Caregiver | Member | Dependant |
|---|---|---|---|---|
| See the family list, roles and who pays until when | Yes | Yes | Yes | n/a |
| Rename or delete the family | Yes | No | No | n/a |
| Invite people (share link) | Yes | Yes (caregiver or member links only) | No | n/a |
| Change roles, remove people | Yes | No | No | n/a |
| Add a dependant | Yes | Yes | No | n/a |
| Edit a dependant's profile and health details | Yes | Yes | No | n/a |
| Turn a dependant into a member (claim link) | Yes | Yes | No | n/a |
| See another adult's cabinet, doses, alerts, diary, health details, BP and sugar | If shared | If shared | No | n/a |
| See a dependant's items | Yes | Yes | No | n/a |
| Act for another adult (snap, add pack, mark taken) | If `act` shared | If `act` shared | No | n/a |
| Act for a dependant | Yes | Yes | No | n/a |
| Get missed dose alerts | If in the chain | If in the chain | No | n/a |
| See the emergency card | Of anyone whose `health` is shared, and dependants | Same | Their own | n/a |
| Change own sharing | Yes | Yes | Yes | n/a |
| Leave | After handing over (oldest caregiver, then oldest member, becomes owner) or deleting the family | Yes | Yes | n/a |

Leaving or being removed ends access at once: every request checks the current membership row, nothing is cached.

A person in two families sees, in each family, only what is shared with that family.

## Acting for someone

The app sends `X-Act-For: <family member id>` on these calls only: `GET /api/cabinet`, `GET /api/packs/:id`, `POST /api/packs`, `PATCH /api/packs/:id`, `POST /api/packs/:id/doses`, `GET /api/doses`. The API checks the permission, switches to the target's household, limits the call to the target person, and records who did it ("done by Kemi"). Removing a pack for someone is not allowed.

## Missed dose chain

Per watched person: first caregiver alerted after their window (30, 60 or 120 minutes), next caregiver after a second window if the dose is still not marked. Quiet hours of each caregiver are respected. It needs consent from the watched adult, or the owner for a dependant. Notification text never names the medicine on the lock screen.

## Entitlements

Table `Entitlement`: family or member, entitlement (`family_care`), source (`launch_free`, `play_subscription`, `promo`, `sponsor`, `admin_grant`, `early_family`), start, end, payer. The app reads coverage from `GET /api/families/:id`. While the paywall flag is off, every family is covered.
