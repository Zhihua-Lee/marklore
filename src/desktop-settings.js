import { t } from "../desktop/i18n.mjs";
// Rows like the rest of Settings: name and a short status on the left,
// switch or buttons on the right.
const setting = (name, note, control, synonyms = "") =>
  `<div class="setting"${synonyms ? ` data-synonyms="${synonyms}"` : ""}><span class="setting-text">${name}${note}</span>${control}</div>`;
export const desktopSettingsMarkup = `
<fieldset id="settings-system" hidden data-desktop-only data-available="false"><legend>${t("系统与更新")}</legend><p class="settings-page-desc">${t("检查更新、托盘驻留、开机启动与文件关联")}</p>
  <section id="system-update-group" class="settings-group" data-group="system-update">
    <h3 class="settings-group-title">${t("版本与更新")}</h3>
    ${setting(`<span>${t("版本")}</span>`, '<small id="update-status" role="status"></small>', `<span class="setting-actions"><button id="update-notes" hidden>${t("更新说明")}</button><button id="update-action">${t("检查更新")}</button></span>`, t("后台与系统"))}
    ${setting(`<label for="check-updates">${t("启动时检查更新")}</label>`, `<small>${t("访问 GitHub 查看有没有新版本")}</small>`, '<input id="check-updates" type="checkbox" class="switch">')}
  </section>
  <section class="settings-group" data-group="system-background">
    <h3 class="settings-group-title">${t("后台与启动")}</h3>
    ${setting(`<label for="close-to-tray">${t("关闭窗口后留在托盘")}</label>`, `<small>${t("后台保留标签与草稿")}</small>`, '<input id="close-to-tray" type="checkbox" class="switch">', t("后台与系统"))}
    ${setting(`<label for="start-at-login">${t("开机启动到托盘")}</label>`, '<small id="startup-status"></small>', '<input id="start-at-login" type="checkbox" class="switch">', t("后台与系统"))}
    ${setting(`<span>${t("Windows 启动管理")}</span>`, `<small>${t("在 Windows 设置中查看或启用开机启动项")}</small>`, `<span class="setting-actions"><button id="update-startup" hidden>${t("更新路径")}</button><button id="startup-settings">${t("启动管理")}</button></span>`)}
    ${setting(`<span>${t("当前窗口")}</span>`, `<small>${t("隐藏到托盘可保留标签和草稿；完全退出会关闭程序")}</small>`, `<span class="setting-actions"><button id="hide-to-tray">${t("隐藏到托盘")}</button><button id="quit-app">${t("完全退出")}</button></span>`, t("托盘 后台与系统"))}
  </section>
  <section class="settings-group" data-group="system-files">
    <h3 class="settings-group-title">${t("文件关联与数据")}</h3>
    ${setting(`<span>${t("Markdown 文件关联")}</span>`, '<small id="association-status" role="status"></small>', `<span class="setting-actions"><button id="register-markdown">${t("注册")}</button><button id="manage-defaults">${t("默认应用…")}</button></span>`)}
    ${setting(`<label for="other-formats">${t("其他格式：diff / patch")}</label>`, '<small id="other-formats-status"></small>', '<input id="other-formats" type="checkbox" class="switch">')}
    ${setting(`<label for="portable-mode">${t("便携模式")}</label>`, '<small id="portable-status"></small>', '<input id="portable-mode" type="checkbox" class="switch">')}
  </section>
  <p id="desktop-executable" class="setting-footnote"></p>
  <p id="desktop-index" class="setting-footnote" hidden></p>
</fieldset>`;

export function wireDesktopSettings({
  api,
  close,
  report,
  flush,
  formatsChanged = () => {},
}) {
  if (!api?.desktopStatus) return () => {};
  const q = (s) => document.querySelector(s),
    section = q("#settings-system");
  section.dataset.available = "true";
  q("#appearance")?.dispatchEvent(
    new CustomEvent("folio:settings-availability"),
  );
  let busy = false,
    status,
    revision = 0;
  function paint() {
    if (!status) return;
    if (!busy) {
      q("#close-to-tray").checked = status.closeToTray;
      q("#start-at-login").checked =
        status.startup || status.startupOtherVersion;
      q("#other-formats").checked = status.otherFormats === true;
      q("#check-updates").checked = status.checkUpdates === true;
    }
    q("#update-startup").hidden = !status.startupOtherVersion;
    for (const node of section.querySelectorAll("button,input"))
      node.disabled = busy;
    q("#close-to-tray").disabled = busy || !status.trayAvailable;
    q("#hide-to-tray").disabled = busy || !status.trayAvailable;
    for (const id of [
      "start-at-login",
      "register-markdown",
      "manage-defaults",
      "startup-settings",
      "update-startup",
    ])
      q("#" + id).disabled = busy || !status.supported;
    const owner = (item) =>
      t("{extension}：{owner}", {
        extension: item.extension,
        owner: item.ours
          ? "Marklore"
          : item.known
            ? t("其他应用")
            : t("未读取到用户默认项"),
      });
    const associations = (status.defaults || [])
      .filter((item) => !item.other)
      .map(owner)
      .join(t("；"));
    const registration = status.registered
      ? status.registeredHere
        ? t("已注册")
        : t("注册指向其他版本")
      : t("未注册");
    q("#register-markdown").textContent = status.registered
      ? t("更新")
      : t("注册");
    q("#association-status").textContent = !status.supported
      ? t("仅 Windows 打包版可用")
      : `${registration} · ${associations}`;
    // Off: what turning it on does. On: the same association status as
    // Markdown's, once Marklore is registered.
    q("#other-formats-status").textContent = !status.otherFormats
      ? t("打开 .diff / .patch（统一 diff），只读查看；不进笔记库")
      : status.supported && status.registered
        ? (status.defaults || [])
            .filter((item) => item.other)
            .map(owner)
            .join(t("；"))
        : t("已开启；可从“打开”、拖入或文件夹中打开");
    q("#startup-status").textContent = status.startupOtherVersion
      ? t("指向其他版本，请更新路径")
      : status.startup && !status.startupEnabled
        ? t("已被系统禁用")
        : "";
    q("#desktop-executable").textContent = t("当前程序：{path}", {
      path: status.executable,
    });
    // Which library index answers backlinks and search, for support.
    q("#desktop-index").hidden = !status.index;
    q("#desktop-index").textContent =
      status.index === "native"
        ? t("链接与搜索：原生索引")
        : t("链接与搜索：JavaScript 索引");
    // Updates: the installer or the zip copy is replaced in place, so the
    // program path, file association and startup entry stay the same.
    const update = status.update || {},
      current = update.current || "";
    // Shown by the packaged app only (the browser preview has no updates).
    q("#system-update-group").hidden = !status.update;
    for (const id of ["update-action", "check-updates"])
      q("#" + id).closest(".setting").hidden = !status.update;
    q("#update-status").textContent =
      status.restarting && update.ready
        ? t("正在更新，完成后自动重新打开…")
        : update.downloading
          ? t("正在下载 v{version}… {progress}%", {
              version: update.latest,
              progress: update.progress || 0,
            })
          : update.checking
            ? t("正在检查…")
            : update.error
              ? `v${current} · ${update.error}`
              : update.available
                ? update.kind === "page"
                  ? t("v{version}，有新版本 v{latest}，请从发布页下载", {
                      version: current,
                      latest: update.latest,
                    })
                  : t("v{version}，有新版本 v{latest}；更新后自动重新打开", {
                      version: current,
                      latest: update.latest,
                    })
                : update.latest
                  ? t("v{version}，已是最新版本", { version: current })
                  : `v${current}`;
    q("#update-action").textContent = update.available
      ? update.kind === "page"
        ? t("前往下载")
        : t("更新到 v{version}", { version: update.latest })
      : t("检查更新");
    q("#update-notes").hidden = !update.latest;
    const portable = status.portable || {};
    if (!busy) q("#portable-mode").checked = Boolean(portable.on);
    q("#portable-mode").disabled = busy || !portable.available;
    q("#portable-status").textContent = portable.installed
      ? t("安装版不支持；需要随身携带请使用 zip 版")
      : !portable.available
        ? t("仅打包版可用")
        : status.restarting
          ? t("正在重启 Marklore…")
          : portable.on
            ? t("数据在 {folder}", { folder: portable.folder })
            : t("数据存到程序旁的 data 文件夹，可随 U 盘携带");
  }
  async function refresh() {
    if (busy) return;
    const current = ++revision;
    try {
      const next = await api.desktopStatus();
      if (current === revision) {
        status = next;
        paint();
      }
    } catch (error) {
      if (current === revision) report(error.message);
    }
  }
  async function change(action) {
    if (busy) return;
    revision++;
    busy = true;
    paint();
    try {
      // Switching data folders restarts Folio: save tabs and drafts first.
      if (action.type === "portable" || action.type === "updateApply")
        await flush?.();
      status = await api.desktopAction(action);
    } catch (error) {
      report(error.message);
    } finally {
      busy = false;
      paint();
    }
  }
  q("#close-to-tray").onchange = (event) =>
    change({ type: "background", value: event.target.checked });
  q("#start-at-login").onchange = (event) =>
    change({ type: "startup", value: event.target.checked });
  q("#update-startup").onclick = () => change({ type: "startup", value: true });
  q("#other-formats").onchange = async (event) => {
    await change({ type: "otherFormats", value: event.target.checked });
    formatsChanged();
  };
  q("#check-updates").onchange = (event) =>
    change({ type: "updateAuto", value: event.target.checked });
  q("#update-notes").onclick = () => change({ type: "updatePage" });
  // One click downloads, checks and installs, then Marklore restarts.
  q("#update-action").onclick = async () => {
    const update = status?.update || {};
    if (!update.available) return change({ type: "updateCheck" });
    if (update.kind === "page") return change({ type: "updatePage" });
    await change({ type: "updateDownload" });
    if (status?.update?.ready) await change({ type: "updateApply" });
  };
  q("#portable-mode").onchange = (event) =>
    change({ type: "portable", value: event.target.checked });
  for (const [id, type] of [
    ["register-markdown", "register"],
    ["manage-defaults", "defaults"],
    ["startup-settings", "startupSettings"],
  ])
    q("#" + id).onclick = () => change({ type });
  q("#hide-to-tray").onclick = () =>
    close("hide").catch((error) => report(error.message));
  q("#quit-app").onclick = () =>
    close("quit").catch((error) => report(error.message));
  q("#weight").addEventListener("click", refresh);
  window.addEventListener("focus", () => {
    if (q("#appearance").open) refresh();
  });
  api.on("update", ({ state, result, found } = {}) => {
    if (state && status) {
      status = { ...status, update: state };
      paint();
    }
    if (result)
      report(
        result.updated
          ? t("已更新到 v{version}", { version: result.version })
          : t("未能更新到 v{version}；可从发布页下载安装", {
              version: result.version,
            }),
      );
    if (found)
      report(
        t("有新版本 v{version}：设置 → 系统与更新 → 版本", { version: found }),
      );
  });
  api.on("desktop-settings", () => {
    if (q("#appearance").open) refresh();
  });
  return () => {
    q("#appearance").dispatchEvent(
      new CustomEvent("folio:open-section", { detail: "settings-system" }),
    );
    q("#close-to-tray").focus();
    refresh();
  };
}
