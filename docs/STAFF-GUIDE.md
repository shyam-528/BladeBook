# HoneyGlow staff guide

**Local rehearsal only.** Use demo accounts, synthetic customer details and the fake code shown on the development screen. Keep real phone numbers, payments and customer messages out of this rehearsal.

## Start the day

1. Open [staff sign-in](http://localhost:3000/admin/login) and use your assigned role. Ask the developer for demo access if needed. Sign out before changing users.
2. Open **Today**. Check the date and chair, then compare shifts, breaks, holidays and existing appointments with the shop rota. Times are in India Standard Time. Escalate mismatches before taking a booking.
3. The owner can check services, prices, working hours and time off in **Manage**. Reception can use **Today**, **Customers** and **Money**. A barber sees their own chair.

## Take a booking

- For a phone request, use **Today → New booking**. Confirm the service, barber, date, time and price with the customer. Check the saved entry before retrying. If the time is taken, offer another open slot.
- For a walk-in, choose **Join walk-in queue** on the homepage or open [Queue](http://localhost:3000/queue). Select the service and join once. Use the queue display for ticket numbers. A ticket is separate from a timed appointment.
- For online practice, open [Book](http://localhost:3000/book), choose a service and a future day, then select a time. The countdown holds the slot temporarily. If it expires, choose a new time. Only **Booking confirmed** means it is saved.
- The customer chooses booking updates and marketing separately. Leave both unchecked unless the customer explicitly chooses them. A request for a login code is not marketing consent.

## Change an appointment or serve a customer

- Owners and receptionists can open **Today**, choose a **Schedule date** up to 30 days ahead and select **View day**. Check the customer's name, masked number, barber and time. Only upcoming confirmed appointments have desk change controls. The future schedule hides today's queue and check-in controls.
- Choose **Reschedule**, select a date and one of the available times for the same barber, then confirm with **Move booking**. Use **View new day** if the appointment moved to another date. The existing free-change deadline applies. A fully booked day shows no other times.
- Choose **Cancel booking** and read the warning. **Keep booking** closes the dialog without making a change. **Confirm cancellation** releases the slot. Review late cancellations or uncertain refunds with the owner. If another person has changed the booking, refresh before trying again.

- Ask the customer to open [My bookings](http://localhost:3000/my-bookings) and sign in with the same mobile number. **Reschedule → Move booking** changes the time. **Cancel → Cancel booking** removes the appointment from Upcoming. Check the updated list before attempting another change.
- If a change is unavailable, ask the owner to review the policy and the existing booking. Never ask a customer to read a verification code aloud or forward a private link.
- For an arrival, find the correct chair and booking in **Today**. Check the customer in, start service and mark it complete only after the work is done. Mark a no-show only after verifying the booking and arrival with reception.

## Close the day

1. Review **Money** with the owner. Compare recorded payments, expenses and refunds against the shop's separate cash and provider records. The dashboard cannot record an appointment cash settlement, issue a refund or lock a day. Inventory movements do not collect payment.
2. A browser return screen or screenshot does not prove an online payment. If the status is pending or inconsistent, stop and escalate. Do not charge again or promise a refund twice.
3. Record discrepancies with the appointment or ticket reference and IST time. Exclude names, mobiles, codes and private links. Sign out on shared devices.

## If something breaks

Refresh once and look up the existing entry. If the schedule is unavailable, keep a private list of callback requests with the minimum necessary details. Avoid promising a slot until the schedule is back and checked. Report the affected screen, time and non-sensitive reference to the owner. The developer's [runbook](RUNBOOK.md) covers recovery.
