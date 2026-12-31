const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
const day = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export const formatDateTime = (iso: string | null | undefined) => (iso ? dateTime.format(new Date(iso)) : "—");
export const formatDay = (iso: string | null | undefined) => (iso ? day.format(new Date(iso)) : "—");
export const formatPaise = (paise: number) => rupees.format(paise / 100);
export const formatCount = (n: number) => n.toLocaleString("en-IN");
