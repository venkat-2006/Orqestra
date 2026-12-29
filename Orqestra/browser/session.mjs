export async function selectOrCreate(page, user, createUser) {
  if (createUser) await page.getByRole('button', { name: 'Register' }).click();
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: createUser ? 'Create account' : 'Sign in', exact: true }).click();
}
