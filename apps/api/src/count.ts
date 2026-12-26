/** "1 film", "2 films". */
export const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
