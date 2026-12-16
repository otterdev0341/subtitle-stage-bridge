export function RelayBrand() {
  return (
    <>
      <img className="relay-otter-mark" src="/brand/otter.svg" width={32} height={32} alt="" />
      <span>
        live<span className="relay-brand-light">{" relay"}</span>
      </span>
    </>
  );
}

export function RelayMascot({ className }: { className: string }) {
  return (
    <img
      className={className}
      src="/brand/otter.webp"
      width={512}
      height={512}
      alt=""
      decoding="async"
      draggable={false}
    />
  );
}
