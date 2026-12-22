const root = document.documentElement;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => root.dataset.theme ? root.dataset.theme === "dark" : systemDark.matches;
const showIcon = () => root.classList.toggle("night", isDark());

// Day and night button. Remembers the choice.
document.getElementById("theme").addEventListener("click", () => {
  root.dataset.theme = isDark() ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch (e) {}
});
new MutationObserver(showIcon).observe(root, { attributeFilter: ["data-theme"] });
systemDark.addEventListener("change", showIcon);
showIcon();

document.getElementById("year").textContent = new Date().getFullYear();

// Contact form. Netlify receives it and emails it to you.
const form = document.getElementById("form");
const note = document.getElementById("note");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  note.textContent = "Sending...";
  try {
    const reply = await fetch("/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(new FormData(form)).toString(),
    });
    if (!reply.ok) throw new Error(reply.status);
    form.reset();
    note.textContent = "Thank you! Your message was sent. I'll get back to you soon.";
  } catch (e) {
    note.textContent = "Your message didn't go through. Please try again, or email joshiexzz.11@gmail.com.";
  }
  button.disabled = false;
});
