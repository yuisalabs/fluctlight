export const MIN_PASSWORD_LENGTH = 8

// Counted in code points so one emoji is one character, here and in every screen.
export const passwordLongEnough = (password: string): boolean => [...password].length >= MIN_PASSWORD_LENGTH
