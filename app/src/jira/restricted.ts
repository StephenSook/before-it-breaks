// While Atlassian migrates a site, Jira answers apps with 403 "Tenant is restricted: migration" and the person's own
// browser still works. Say that, instead of a sentence about their boards or fields that is not true.

export const RESTRICTED = 'Atlassian is migrating this Jira site right now, and apps can not read it until that ends. Try again later.';

/** True when Jira's answer says the whole site is closed to apps for now. */
export function isRestricted(status: number, errorText: string): boolean {
  return status === 403 && /tenant is restricted/i.test(errorText);
}
