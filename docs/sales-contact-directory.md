# Organizing Sales contacts

Open **Contacts** (or **My contacts** for an agent). Each row shows the industry, the person who added the contact and the current assignee. Select an industry to filter the list. Managers can also filter by **Added by** and **Assigned to** and open **Contact totals by team member**. Totals cover active CRM contacts visible to the signed-in user across all pages. Blank industries are Uncategorized. Unknown historical creators are left unknown.

## Adding people

Use **Add contact** for one person, or **Upload contacts** for CSV or Excel. Use Name and Email or Phone as headings, with Company and Industry when available. A default industry fills empty spreadsheet cells. Up to 1,000 contacts fit in one upload. Agents automatically own their additions. Manager additions start unassigned. Uploads that match existing or restricted rows are skipped. Existing ownership and the original creator are preserved.

## Assigning contacts

From **Contacts**, choose **View unassigned**, then optionally filter by industry or creator. Check individual rows, select a page or select up to 1,000 matching rows. Choose an active agent and confirm **Assign selected**. Repeat with the next group for another agent. If someone else assigned a selected contact first, refresh and select again. An agent sees only their assigned contacts.

**Import & assign** also offers the contact uploader. The private lead pool on that screen is separate. Businesses awaiting research, suppression review or approval stay out of contact totals until converted. This release does not reclassify or assign existing records. Managers can still call their accessible contacts.

## Verification

The rollback-only script `scripts/sales/contact-directory.sql` exercises authenticated role switching against an isolated database with three disposable Sales accounts. It checks a 1,000-row import, retry, industry and creator filters, atomic bulk assignment, and visibility for both agents. Do not run fixtures in production.
