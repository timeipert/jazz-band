// The tabs that switch between the views of the page, and the colour theme.

const VIEW_KEY = "jazz-band-view";
const THEME_KEY = "jazz-band-theme";

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Remembering is optional.
  }
};

/** Tab buttons carry `data-view`, the matching sections are `view-<name>`. */
export function createTabs(bar: HTMLElement, onShow: (view: string) => void) {
  const tabs = [...bar.querySelectorAll<HTMLButtonElement>("[data-view]")];
  let active = "";

  function show(view: string) {
    if (!tabs.some((t) => t.dataset.view === view)) view = tabs[0].dataset.view!;
    active = view;
    for (const tab of tabs) {
      const on = tab.dataset.view === view;
      tab.setAttribute("aria-selected", String(on));
      document.getElementById(`view-${tab.dataset.view}`)!.hidden = !on;
    }
    write(VIEW_KEY, view);
    onShow(view);
  }

  for (const tab of tabs) tab.addEventListener("click", () => show(tab.dataset.view!));
  return {
    show,
    /** Shows the n-th tab (0-based), for the number keys. */
    showAt: (n: number) => tabs[n] && show(tabs[n].dataset.view!),
    restore: () => show(read(VIEW_KEY) ?? ""),
    active: () => active,
  };
}

/** "auto" follows the system; "light" and "dark" fix the theme. */
export function createTheme(select: HTMLSelectElement, onChange: () => void) {
  const apply = () => {
    if (select.value === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = select.value;
    onChange();
  };
  const stored = read(THEME_KEY);
  select.value = stored === "light" || stored === "dark" ? stored : "auto";
  select.addEventListener("change", () => {
    write(THEME_KEY, select.value);
    apply();
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", apply);
  apply();
}
