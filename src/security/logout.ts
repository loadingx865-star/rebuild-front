export async function revokeAndClearSession(
  revoke: () => Promise<void>,
  clearLocal: () => void,
  navigateToLogin: () => Promise<unknown>,
): Promise<boolean> {
  try {
    await revoke()
  } catch {
    return false
  }
  clearLocal()
  await navigateToLogin()
  return true
}
