const longDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

/** What a reminder says. Dates are plain calendar dates, such as "2027-03-31". */
export function reminderEmail(
  service: { name: string; itemType: string; expiryDate: string; projectName: string },
  today: string,
): { subject: string; text: string } {
  const date = longDate.format(new Date(`${service.expiryDate}T00:00:00Z`));
  const expiry = `${service.expiryDate < today ? 'expired' : 'expires'} on ${date}`;
  return {
    subject: `Reminder: ${service.name} ${expiry}`,
    text: [
      `${service.name} ${expiry}.`,
      '',
      `Project: ${service.projectName}`,
      `Service: ${service.name}`,
      `Type: ${service.itemType}`,
      `Expiry date: ${date}`,
    ].join('\n'),
  };
}
