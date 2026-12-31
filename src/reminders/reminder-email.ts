const longDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

/** What a reminder says. Dates are plain calendar dates, such as "2027-03-31". */
export function reminderEmail(
  service: {
    name: string;
    itemType: string;
    expiryDate: string;
    projectName: string;
    provider: string | null;
    responsibleEmail: string | null;
    autoRenew: boolean;
    renewalUrl: string | null;
  },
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
      ...(service.provider ? [`Provider: ${service.provider}`] : []),
      ...(service.responsibleEmail ? [`Responsible person: ${service.responsibleEmail}`] : []),
      ...(service.renewalUrl ? [`Renew here: ${service.renewalUrl}`] : []),
      ...(service.autoRenew ? ['', 'Auto renewal is on. Please check that the renewal and payment go through.'] : []),
    ].join('\n'),
  };
}
