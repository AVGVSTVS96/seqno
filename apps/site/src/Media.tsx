const files = import.meta.glob<string>("./media/*", {
  eager: true,
  import: "default",
  query: "?url",
})

const dark = "(prefers-color-scheme: dark)"
const narrow = "(max-width: 600px)"
const themes = ["dark", "light"] as const
const images = ["avif", "webp"] as const

function variants(name: string, theme: string, ext: string) {
  const pattern = new RegExp(`/${name}-${theme}-(\\d+)\\.${ext}$`, "u")

  return Object.entries(files)
    .flatMap(([path, url]) => {
      const width = pattern.exec(path)?.[1]

      return width === undefined ? [] : [{ url, width: Number(width) }]
    })
    .toSorted((a, b) => a.width - b.width)
}

const srcset = (name: string, theme: string, ext: string) =>
  variants(name, theme, ext)
    .map(({ url, width }) => `${url} ${width}w`)
    .join(", ")

interface PictureProps {
  readonly name: string
  readonly alt: string
  readonly width: number
  readonly height: number
  readonly sizes: string
  readonly className?: string
  readonly phone?: readonly [width: number, height: number]
}

const looks = (name: string, phone: PictureProps["phone"]) => [
  ...(phone ? [{ name: `${name}-phone`, media: narrow, size: phone }] : []),
  { name, media: undefined, size: undefined },
]

const query = (...parts: ReadonlyArray<string | undefined>) =>
  parts.filter((part) => part !== undefined).join(" and ") || undefined

export function Picture({ name, alt, width, height, sizes, className, phone }: PictureProps) {
  const fallback = variants(name, "light", "webp").at(-1)?.url

  return (
    <picture className={className}>
      {looks(name, phone).flatMap((look) =>
        themes.flatMap((theme) =>
          images.map((ext) => (
            <source
              key={`${look.name}-${theme}-${ext}`}
              media={query(look.media, theme === "dark" ? dark : undefined)}
              type={`image/${ext}`}
              srcSet={srcset(look.name, theme, ext)}
              sizes={sizes}
              width={look.size?.[0]}
              height={look.size?.[1]}
            />
          )),
        ),
      )}
      <img src={fallback} alt={alt} width={width} height={height} loading="lazy" decoding="async" />
    </picture>
  )
}

const shotSet = (name: string, ext: string) =>
  Object.entries(files)
    .flatMap(([path, url]) => {
      const width = new RegExp(`/${name}-(\\d+)\\.${ext}$`, "u").exec(path)?.[1]

      return width === undefined ? [] : [`${url} ${width}w`]
    })
    .join(", ")

export function Shot({
  name,
  alt,
  width,
  height,
  sizes,
}: Omit<PictureProps, "className" | "phone">) {
  return (
    <picture>
      <source type="image/avif" srcSet={shotSet(name, "avif")} sizes={sizes} />
      <img
        srcSet={shotSet(name, "webp")}
        sizes={sizes}
        alt={alt}
        width={width}
        height={height}
        loading="lazy"
        decoding="async"
      />
    </picture>
  )
}
