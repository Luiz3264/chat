const $ = (id) => document.getElementById(id);
const messages = $("messages");
const form = $("form");
const input = $("input");
const imageInput = $("image-input");
const imageButton = $("image-button");
const status = $("status");
const nameInput = $("name");
const viewer = $("image-viewer");
const viewerImage = $("viewer-image");

let image;
let name = "";
let nameUpdate = Promise.resolve(true);

$("close-image-viewer").onclick = () => viewer.close();
viewer.onclick = (event) => {
  if (event.target === viewer) viewer.close();
};

function render(message) {
  const li = document.createElement("li");
  li.style.paddingBlock = "0.5ch";
  li.style.color =
    message.user === nameInput.value.trim() ? "var(--fg)" : "gray";
  li.append(`${message.user}: ${message.text}`);

  if (message.image) {
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "image-preview";
    preview.setAttribute("aria-label", "view image");
    const img = document.createElement("img");
    img.className = "message-image";
    img.src = message.image;
    img.alt = "[image]";
    img.loading = "lazy";
    preview.append(img);
    preview.onclick = () => {
      viewerImage.src = img.src;
      viewerImage.alt = img.alt;
      viewer.showModal();
    };
    li.append(preview);
  }

  messages.append(li);
}

const events = new EventSource("/events");
events.addEventListener("identity", (event) => {
  name = JSON.parse(event.data).user;
  nameInput.value = name;
});
events.addEventListener("history", (event) => {
  messages.replaceChildren();
  JSON.parse(event.data).forEach(render);
});
events.onmessage = (event) => render(JSON.parse(event.data));

async function updateName(requestedName) {
  const update = nameUpdate.then(async () => {
    requestedName = requestedName.trim();
    if (!requestedName) {
      nameInput.value = name;
      return false;
    }
    if (requestedName === name) return true;

    const response = await fetch("/name", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: requestedName }),
    });
    if (!response.ok) throw new Error();

    name = requestedName;
    nameInput.value = name;
    return true;
  });
  nameUpdate = update.catch(() => {
    status.textContent = "username could not be changed";
    nameInput.value = name;
    return false;
  });
  return nameUpdate;
}

nameInput.onchange = () => updateName(nameInput.value);
nameInput.onkeydown = (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    nameInput.blur();
  }
};

function updateComposer() {
  input.disabled = Boolean(image);
  input.hidden = Boolean(image);
  form.classList.toggle("image-selected", Boolean(image));
  imageButton.disabled = Boolean(input.value.trim()) && !image;
  imageButton.textContent = "image";
}

input.oninput = updateComposer;
imageButton.onclick = () => imageInput.click();

imageInput.onchange = () => {
  image = imageInput.files[0];
  if (image?.size > 10 * 1024 * 1024) {
    image = undefined;
    imageInput.value = "";
    status.textContent = "must be smaller than 10MB";
  } else {
    if (image) input.value = "";
    status.textContent = "";
  }
  updateComposer();
  if (image) form.requestSubmit();
};

async function resize(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.7),
  );
  if (!blob || blob.size > 10 * 1024 * 1024) {
    throw new Error("image is too large");
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

form.onsubmit = async (event) => {
  event.preventDefault();
  if (nameInput.value.trim() !== name && !(await updateName(nameInput.value))) {
    return;
  }
  if (!(await nameUpdate) || (!input.value.trim() && !image)) return;
  status.textContent = "";

  try {
    const response = await fetch("/message", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: image ? "" : input.value,
        image: image ? await resize(image) : undefined,
      }),
    });
    if (!response.ok) throw new Error();

    input.value = "";
    image = undefined;
    imageInput.value = "";
    updateComposer();
  } catch (error) {
    status.textContent =
      error.message === "image is too large"
        ? error.message
        : "could not be sent";
  }
};
