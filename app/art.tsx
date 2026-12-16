const paths = {
  orders: "M5 4h14v17H5z M9 2h6v4H9z M9 11h6m-6 5h4",
  supplier:
    "M3 10l2-7h14l2 7a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0 M5 13v8h14v-8m-9 8v-5h4v5",
  plus: "M12 5v14M5 12h14",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  pending: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  quoted: "M4 17a9 8 0 1 1 4 2l-5 2zM8 11h8m-8 4h4",
  done: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6",
  all: "M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z",
  close: "M6 6l12 12M6 18 18 6",
  refresh: "M20 10A8 8 0 1 0 19 16M20 4v6h-6",
  arrow: "M9 6l6 6-6 6",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Scene({ name }: { name: string }) {
  const i = [
    /大理|云南/,
    /三亚|海南/,
    /四川/,
    /厦门/,
    /西藏/,
    /杭州/,
  ].findIndex((re) => re.test(name));
  const [sky, hill, near, water] = [
    ["#b7ddfa", "#759fc4", "#34658a", "#58bdbf"],
    ["#8cdef4", "#48acb1", "#187974", "#17b6ce"],
    ["#fce7bd", "#9aaf8c", "#37655d", "#69b297"],
    ["#ffd9be", "#d7876e", "#934f4e", "#73b5c3"],
    ["#dfe1ff", "#838bbc", "#444c89", "#8da9d7"],
    ["#c9ebdf", "#84b8aa", "#36796e", "#93cdc6"],
  ][i < 0 ? 0 : i];
  return (
    <svg className="scene" viewBox="0 0 64 50" aria-hidden>
      <rect width="64" height="50" fill={sky} />
      <circle cx={i % 2 ? 45 : 17} cy="12" r="7" fill="#fff8dc" />
      <path d="M0 30 11 16 19 22 36 6 49 23 54 19 64 29V40H0" fill={hill} />
      <path d="M25 16 36 6 45 18 36 13 34 16 31 14" fill="#fff" opacity=".86" />
      <path d="M0 19Q10 21 22 29T64 17V38H0" fill={near} />
      <path d="M0 33H64V50H0" fill={water} />
      <path d="M5 37h19m-9 4h13m17 4h10M37 36h18" stroke="#fff" opacity=".6" />
      {i === 1 || i === 3 ? (
        <path
          d="M0 50Q15 39 38 50M9 48Q17 29 11 20Q4 21 2 27Q2 18 10 18Q3 16 0 18Q3 12 11 16Q12 9 20 8L14 16Q24 11 28 19L15 18Q23 21 20 28L13 20Q19 35 14 48"
          fill={near}
        />
      ) : (
        <path d="M34 40h15l-4 3h-8" fill="#233d49" />
      )}
      {i !== 1 && i !== 3 && <path d="M42 38V24L33 38" fill="white" />}
    </svg>
  );
}
