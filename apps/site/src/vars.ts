type Vars = Readonly<Record<`--${string}`, string | number>>

export const vars = (values: Vars) => values
