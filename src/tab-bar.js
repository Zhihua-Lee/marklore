import { t } from "../desktop/i18n.mjs";
import { icon } from "./icons.js";
import {
  groupColors,
  groupFill,
  groupInk,
  normalizeGroups,
  moveGroupedTab,
  moveGroup,
  dropTarget,
} from "./tab-groups.js";
import "./tab-bar.css";

export function createTabBar({
  tabs,
  groups,
  active,
  activate,
  close,
  dirty,
  context,
  changed,
  report,
  // Whether a folded group's pill shows how many tabs it holds.
  showCounts = () => false,
}) {
  const host = document.querySelector("#tabs"),
    nodes = new Map(),
    headers = new Map();
  let visibleId,
    drag = null,
    dragged = false,
    frame,
    resizeFrame,
    motion = null,
    scrollTarget = null,
    browseFrame = 0;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const svgNS = "http://www.w3.org/2000/svg";
  const curves = document.createElementNS(svgNS, "svg"),
    paths = new Map();
  curves.classList.add("tab-group-lines");
  curves.setAttribute("aria-hidden", "true");
  host.parentElement.append(curves);
  function drawGroups() {
    const viewport = host.getBoundingClientRect(),
      parent = host.parentElement.getBoundingClientRect();
    curves.style.left = viewport.left - parent.left + "px";
    curves.style.top = viewport.top - parent.top + "px";
    curves.style.width = viewport.width + "px";
    curves.style.height = viewport.height + "px";
    curves.setAttribute("viewBox", `0 0 ${viewport.width} ${viewport.height}`);
    curves.classList.toggle("hidden", dragged);
    curves.classList.toggle("moving", !!motion);
    const seen = new Set(),
      ratio = devicePixelRatio || 1;
    const snap = (n) => Math.round(n * ratio) / ratio;
    for (const group of groups()) {
      const header = headers.get(group.id);
      if (!header?.isConnected) continue;
      const members = tabs
        .filter((t) => t.groupId === group.id)
        .map((t) => nodes.get(t.id))
        .filter((n) => n && !n.hidden);
      // One straight line just below the group's tabs, from the pill to the
      // last tab; a folded group shows only its pill. The current tab keeps
      // the same card as anywhere else: nothing is drawn around it.
      if (!members.length) continue;
      const first = header.getBoundingClientRect(),
        last = members.at(-1).getBoundingClientRect();
      const y = snap(
          members[0].getBoundingClientRect().bottom - viewport.top + 2,
        ),
        start = snap(first.left - viewport.left + 3),
        end = snap(last.right - viewport.left - 3);
      const d = `M ${start} ${y} H ${end}`;
      let path = paths.get(group.id);
      if (!path) {
        path = document.createElementNS(svgNS, "path");
        paths.set(group.id, path);
        curves.append(path);
      }
      path.setAttribute("d", d);
      // A style, not the attribute: the colour is a theme variable.
      path.style.stroke = groupColors[group.color];
      seen.add(group.id);
    }
    for (const [id, path] of paths)
      if (!seen.has(id)) {
        path.remove();
        paths.delete(id);
      }
  }
  // A running fold: its animations, cancelled when anything else moves tabs.
  function settleMotion(refresh = true) {
    if (!motion) return;
    const old = motion;
    motion = null;
    for (const animation of old.animations) animation.cancel();
    curves.classList.remove("moving");
    curves.classList.toggle("hidden", dragged);
    if (refresh) update();
    else overflow();
  }
  // Folding moves tabs instead of resizing them: the new layout is applied at
  // once and every tab slides from where it was (FLIP, a transform the
  // compositor runs); tabs a fold reveals slide out from under the pill,
  // fading in. Nothing is measured while it runs; the group lines are drawn
  // again when it ends. (Animating widths relaid the whole strip each frame.)
  function toggleGroup(group) {
    settleMotion(false);
    const shown = () =>
      [...headers.values(), ...nodes.values()].filter(
        (node) => node.isConnected && !node.hidden,
      );
    const before = new Map(
      shown().map((node) => [node, node.getBoundingClientRect().left]),
    );
    group.collapsed = !group.collapsed;
    update();
    changed();
    if (reducedMotion.matches) return;
    const run = { groupId: group.id, animations: [] };
    motion = run;
    curves.classList.add("moving");
    const pill = headers.get(group.id)?.getBoundingClientRect();
    const timing = { duration: 220, easing: "cubic-bezier(.22,1,.36,1)" };
    for (const node of shown()) {
      const left = node.getBoundingClientRect().left,
        from = before.get(node);
      if (from === undefined) {
        const offset = Math.min(0, (pill?.right ?? left) - left);
        run.animations.push(
          node.animate(
            [
              { transform: `translateX(${offset}px)`, opacity: 0 },
              { transform: "none", opacity: 1 },
            ],
            timing,
          ),
        );
      } else if (Math.abs(from - left) >= 0.5)
        run.animations.push(
          node.animate(
            [
              { transform: `translateX(${from - left}px)` },
              { transform: "none" },
            ],
            timing,
          ),
        );
    }
    Promise.all(run.animations.map((animation) => animation.finished))
      .then(() => {
        if (motion === run) settleMotion(false);
      })
      .catch(() => {});
  }
  const changedOrder = () => {
    update();
    changed();
  };
  function reveal(doc) {
    const group = groups().find((g) => g.id === doc?.groupId);
    if (group) {
      if (motion?.groupId === group.id) settleMotion(false);
      group.collapsed = false;
    }
  }
  function update() {
    normalizeGroups(tabs, groups());
    for (const [id, node] of nodes)
      if (!tabs.some((t) => t.id === id)) {
        node.remove();
        nodes.delete(id);
      }
    for (const [id, node] of headers)
      if (!groups().some((g) => g.id === id)) {
        node.remove();
        headers.delete(id);
      }
    const order = [],
      placed = new Set();
    for (const doc of tabs) {
      const group = groups().find((g) => g.id === doc.groupId);
      if (group && !placed.has(group.id)) {
        placed.add(group.id);
        let header = headers.get(group.id);
        if (!header) {
          header = document.createElement("button");
          header.className = "tab-group";
          header.dataset.groupId = group.id;
          header.onclick = () => {
            if (dragged) return;
            toggleGroup(group);
          };
          header.oncontextmenu = (e) => {
            e.preventDefault();
            context(e, [
              [t("编辑分组…"), () => editGroup(null, group)],
              [
                group.collapsed ? t("展开分组") : t("折叠分组"),
                () => {
                  toggleGroup(group);
                },
              ],
              [
                t("取消分组（保留标签）"),
                () => {
                  for (const t of tabs)
                    if (t.groupId === group.id) t.groupId = null;
                  changedOrder();
                },
              ],
            ]);
          };
          headers.set(group.id, header);
        }
        const members = tabs.filter((t) => t.groupId === group.id),
          current = members.includes(active());
        // Just the name, as wide as it is; a folded group can also say how
        // many tabs it holds (Settings), and always does in its tooltip.
        header.textContent =
          [group.name, group.collapsed && showCounts() ? members.length : ""]
            .filter((part) => part !== "")
            .join(" · ") + (members.some(dirty) ? " ●" : "");
        header.title =
          t("{name} · {count} 篇", {
            name: group.name,
            count: members.length,
          }) + (current ? t(" · 当前：{name}", { name: active().name }) : "");
        header.setAttribute(
          "aria-label",
          t("分组 {name}", { name: group.name }),
        );
        header.setAttribute("aria-expanded", String(!group.collapsed));
        header.classList.toggle("contains-active", current);
        header.style.setProperty("--group-color", groupColors[group.color]);
        header.style.setProperty("--group-fill", groupFill(group.color));
        header.style.setProperty("--group-ink", groupInk(group.color));
        order.push(header);
      }
      let node = nodes.get(doc.id);
      if (!node) {
        node = document.createElement("div");
        node.dataset.id = doc.id;
        const label = document.createElement("button");
        label.className = "tab-label";
        label.setAttribute("role", "tab");
        // A press and release of the pointer activates in finish(); this
        // click is the keyboard's (Enter, Space).
        label.onclick = (e) => {
          if (!e.detail && !dragged) activate(doc);
        };
        const x = document.createElement("button");
        x.className = "tab-close";
        x.innerHTML = icon("close");
        x.onclick = () => Promise.resolve(close(doc)).catch(report);
        node.append(label, x);
        // Middle click closes, as in a browser (narrow tabs hide the ×).
        node.onmousedown = (e) => {
          if (e.button === 1) e.preventDefault();
        };
        node.onauxclick = (e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          Promise.resolve(close(doc)).catch(report);
        };
        node.oncontextmenu = (e) => {
          e.preventDefault();
          context(e, null, doc);
        };
        nodes.set(doc.id, node);
      }
      const startTab = doc.kind === "start";
      node.className =
        "tab" +
        (active() === doc ? " active" : "") +
        (group ? " grouped" : "") +
        (startTab ? " start-tab" : "");
      node.hidden = !!group?.collapsed;
      node.inert = !!group?.collapsed;
      if (group?.collapsed) node.setAttribute("aria-hidden", "true");
      else node.removeAttribute("aria-hidden");
      node.style.setProperty(
        "--group-color",
        group ? groupColors[group.color] : "transparent",
      );
      const label = node.querySelector(".tab-label");
      const text = (dirty(doc) ? "● " : "") + doc.name;
      if (startTab) {
        if (label.dataset.startName !== doc.name) {
          label.dataset.startName = doc.name;
          label.innerHTML = `<span class="tab-icon" aria-hidden="true">${icon("home")}</span><span class="tab-name"></span>`;
          label.querySelector(".tab-name").textContent = doc.name;
        }
        label.dataset.initial = "";
      } else {
        delete label.dataset.startName;
        if (label.textContent !== text) {
          // The extension is its own span, so a narrow tab can leave it out
          // and spend its few characters on the name.
          const ext = doc.name.match(/\.(md|markdown|mdown|mkd|txt)$/i)?.[0];
          label.replaceChildren(
            ext ? text.slice(0, -ext.length) : text,
            ...(ext
              ? [
                  Object.assign(document.createElement("span"), {
                    className: "tab-ext",
                    textContent: ext,
                  }),
                ]
              : []),
          );
        }
        // A tab shrunk to a circle shows just the name's first character
        // (a dot first when unsaved).
        label.dataset.initial =
          (dirty(doc) ? "●" : "") + (Array.from(doc.name.trim())[0] || "");
      }
      // The full name, also when a narrow tab hides the extension.
      label.setAttribute("aria-label", text);
      label.tabIndex = active() === doc ? 0 : -1;
      label.setAttribute("aria-selected", String(active() === doc));
      node
        .querySelector(".tab-close")
        .setAttribute("aria-label", t("关闭 {name}", { name: doc.name }));
      order.push(node);
    }
    order.forEach((node, i) => {
      if (host.children[i] !== node)
        host.insertBefore(node, host.children[i] || null);
    });
    if (visibleId !== active()?.id) {
      stopBrowse();
      visibleId = active()?.id;
      const node = nodes.get(visibleId);
      (node?.hidden ? headers.get(active()?.groupId) : node)?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
      });
    }
    overflow();
  }
  // Whether the tabs need the < > arrows, from their laid-out widths. Not
  // scrollWidth: a fold slides tabs with transforms, which would count as
  // overflow for a moment and flash the arrows (the strip then narrowed and
  // widened again under the moving tabs).
  function overflowing() {
    const shown = [...host.children].filter(
      (node) => !node.hidden && node.offsetWidth,
    );
    if (!shown.length) return false;
    const first = shown[0],
      last = shown.at(-1);
    return (
      last.offsetLeft + last.offsetWidth - first.offsetLeft >
      host.clientWidth + 1
    );
  }
  function overflow() {
    document.querySelector(".topbar").dataset.overflow = String(overflowing());
    document.querySelector("#tabs-back").disabled = host.scrollLeft < 1;
    document.querySelector("#tabs-forward").disabled =
      host.scrollLeft >= host.scrollWidth - host.clientWidth - 1;
    const viewport = host.getBoundingClientRect();
    for (const tab of nodes.values()) {
      if (tab.hidden) continue;
      const label = tab.querySelector(".tab-label").getBoundingClientRect(),
        x = tab.querySelector(".tab-close").getBoundingClientRect();
      tab.classList.toggle(
        "edge-clipped",
        Math.min(label.right, viewport.right) -
          Math.max(label.left, viewport.left) <
          28 ||
          x.left < viewport.left ||
          x.right > viewport.right,
      );
    }
    drawGroups();
  }
  function assign(doc, groupId) {
    if (doc.groupId === groupId) return;
    const oldGroup = doc.groupId;
    const after = oldGroup
      ? tabs[tabs.findLastIndex((t) => t.groupId === oldGroup) + 1]?.id
      : undefined;
    moveGroupedTab(tabs, doc.id, groupId ? undefined : after, groupId);
    reveal(doc);
    changedOrder();
  }
  function actions(doc) {
    if (doc?.kind === "start") return [];
    return [
      [t("新建分组…"), () => editGroup(doc)],
      ...groups()
        .filter((g) => g.id !== doc.groupId)
        .map((g) => [
          t("移入分组 · {name}", { name: g.name }),
          () => assign(doc, g.id),
        ]),
      ...(doc.groupId ? [[t("移出分组"), () => assign(doc, null)]] : []),
    ];
  }
  function editGroup(doc, group) {
    const dialog = document.createElement("dialog");
    dialog.className = "group-dialog";
    dialog.setAttribute("aria-label", group ? t("编辑分组") : t("新建分组"));
    dialog.innerHTML = `<form><h2>${group ? t("编辑分组") : t("新建分组")}</h2><label>${t("名称")}<input name="name" aria-label="${t("分组名称")}" maxlength="40" required></label><label>${t("颜色")}<select name="color" aria-label="${t("分组颜色")}"><option value="green">${t("松绿")}</option><option value="blue">${t("雾蓝")}</option><option value="amber">${t("琥珀")}</option><option value="rose">${t("玫瑰")}</option><option value="violet">${t("紫灰")}</option><option value="gray">${t("中性灰")}</option></select></label><div class="dialog-actions"><button type="button" data-cancel>${t("取消")}</button><button type="submit" class="primary">${t("确定")}</button></div></form>`;
    document.body.append(dialog);
    const form = dialog.querySelector("form");
    form.elements.name.value = group?.name || "";
    form.elements.color.value = group?.color || "green";
    dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    form.onsubmit = (e) => {
      e.preventDefault();
      const name = form.elements.name.value.trim();
      if (!name) {
        form.elements.name.focus();
        return;
      }
      if (group)
        Object.assign(group, { name, color: form.elements.color.value });
      else {
        group = {
          id: crypto.randomUUID(),
          name,
          color: form.elements.color.value,
          collapsed: false,
        };
        groups().push(group);
        doc.groupId = group.id;
      }
      changedOrder();
      dialog.close();
      headers.get(group.id)?.focus();
    };
    dialog.showModal();
    form.elements.name.focus();
  }
  new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      // A fold in progress measures again when it ends (settleMotion).
      if (motion) return;
      overflow();
      if (drag) return;
      const node = nodes.get(active()?.id);
      (node?.hidden ? headers.get(active()?.groupId) : node)?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
      });
    });
  }).observe(host);
  host.addEventListener("scroll", overflow, { passive: true });
  function stopBrowse() {
    cancelAnimationFrame(browseFrame);
    browseFrame = 0;
    scrollTarget = null;
  }
  function browse(delta, smooth = true) {
    scrollTarget = Math.max(
      0,
      Math.min(
        host.scrollWidth - host.clientWidth,
        (scrollTarget ?? host.scrollLeft) + delta,
      ),
    );
    if (!smooth || reducedMotion.matches) {
      host.scrollLeft = scrollTarget;
      stopBrowse();
      return;
    }
    if (browseFrame) return;
    let last = performance.now();
    const glide = (now) => {
      const target = Math.min(
        scrollTarget,
        Math.max(0, host.scrollWidth - host.clientWidth),
      );
      const remaining = target - host.scrollLeft;
      if (Math.abs(remaining) < 1 || reducedMotion.matches) {
        host.scrollLeft = target;
        stopBrowse();
        return;
      }
      // Time-based exponential ease-out; repeated input retargets without restarting.
      const step = remaining * (1 - Math.exp(-Math.min(64, now - last) / 65));
      host.scrollLeft += Math.sign(step) * Math.max(1, Math.abs(step));
      last = now;
      browseFrame = requestAnimationFrame(glide);
    };
    browseFrame = requestAnimationFrame(glide);
  }
  for (const [id, direction] of [
    ["tabs-back", -1],
    ["tabs-forward", 1],
  ])
    document.querySelector("#" + id).onclick = () =>
      browse(direction * host.clientWidth * 0.7);
  host.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const delta =
          e.deltaY *
          (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? host.clientWidth : 1);
        browse(delta, e.deltaMode !== 0 || Math.abs(e.deltaY) >= 40);
        e.preventDefault();
      } else stopBrowse();
    },
    { passive: false },
  );
  host.addEventListener("keydown", (e) => {
    if (e.altKey || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
      return;
    const header = e.target.closest(".tab-group");
    if (
      header &&
      (e.ctrlKey || e.metaKey) &&
      e.shiftKey &&
      ["ArrowLeft", "ArrowRight"].includes(e.key)
    ) {
      e.preventDefault();
      const units = [...host.children].filter(
        (n) =>
          n.matches(".tab-group") ||
          (n.matches(".tab") &&
            !tabs.find((t) => t.id === n.dataset.id)?.groupId),
      );
      const at = units.indexOf(header),
        target = units[at + (e.key === "ArrowLeft" ? -1 : 2)];
      if (at === 0 && e.key === "ArrowLeft") return;
      moveGroup(
        tabs,
        header.dataset.groupId,
        target?.dataset.id ||
          tabs.find((t) => t.groupId === target?.dataset.groupId)?.id,
      );
      changedOrder();
      header.focus();
      return;
    }
    if (!e.target.matches(".tab-label")) return;
    e.preventDefault();
    const doc = tabs.find((t) => t.id === e.target.parentElement.dataset.id),
      index = tabs.indexOf(doc);
    if (
      (e.ctrlKey || e.metaKey) &&
      e.shiftKey &&
      ["ArrowLeft", "ArrowRight"].includes(e.key)
    ) {
      const dir = e.key === "ArrowLeft" ? -1 : 1;
      let targetIndex = Math.max(0, Math.min(tabs.length - 1, index + dir));
      if (doc.kind === "start") {
        while (
          targetIndex >= 0 &&
          targetIndex < tabs.length &&
          tabs[targetIndex].groupId
        ) {
          if (
            dir < 0 &&
            targetIndex > 0 &&
            tabs[targetIndex - 1].groupId === tabs[targetIndex].groupId
          )
            targetIndex--;
          else if (
            dir > 0 &&
            targetIndex + 1 < tabs.length &&
            tabs[targetIndex + 1].groupId === tabs[targetIndex].groupId
          )
            targetIndex++;
          else break;
        }
      }
      if (targetIndex === index) return;
      const target = tabs[targetIndex];
      const beforeId = dir < 0 ? target.id : tabs[targetIndex + 1]?.id;
      moveGroupedTab(
        tabs,
        doc.id,
        beforeId,
        doc.kind === "start" ? null : target.groupId || null,
      );
      reveal(doc);
      changedOrder();
      nodes.get(doc.id)?.querySelector(".tab-label").focus();
      return;
    }
    const visible = tabs.filter((t) => !nodes.get(t.id)?.hidden),
      at = visible.indexOf(doc);
    const next = {
      ArrowLeft: visible[(at - 1 + visible.length) % visible.length],
      ArrowRight: visible[(at + 1) % visible.length],
      Home: visible[0],
      End: visible.at(-1),
    }[e.key];
    if (next) {
      activate(next);
      nodes.get(next.id)?.querySelector(".tab-label").focus();
    }
  });
  host.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest(".tab-close")) return;
    const node = e.target.closest(".tab,.tab-group");
    if (!node) return;
    if (motion?.groupId !== node.dataset.groupId) settleMotion();
    stopBrowse();
    host.scrollTo({ left: host.scrollLeft, behavior: "instant" });
    drag = {
      node,
      x: e.clientX,
      current: e.clientX,
      id: e.pointerId,
      left: host.scrollLeft,
      slot: node.getBoundingClientRect(),
    };
    dragged = false;
    // Move the selection on press: activating renders the note first (half a
    // second for a large one), which would hold the highlight back. Only the
    // looks move, not the classes: the current tab is wider, and resizing
    // tabs under the pointer moved the ones after them, so the release could
    // land on another tab and the click was lost. A drag, or a release
    // elsewhere, puts the looks back.
    if (node.classList.contains("tab") && !node.classList.contains("active")) {
      node.classList.add("pressed");
      for (const n of host.querySelectorAll(".tab.active"))
        n.classList.add("leaving");
    }
  });
  // A release on the tab's own place is a click, also after the pointer
  // wandered past the drag threshold and came back.
  function releasedOnSlot(previous, e) {
    if (!e) return false;
    const r = previous.slot,
      shift = host.scrollLeft - previous.left;
    return (
      e.clientX >= r.left - shift &&
      e.clientX <= r.right - shift &&
      e.clientY >= r.top - 4 &&
      e.clientY <= r.bottom + 4
    );
  }
  function paint() {
    if (!drag || !dragged) return;
    curves.classList.add("hidden");
    const box = host.getBoundingClientRect();
    if (drag.current < box.left + 24) host.scrollLeft -= 8;
    else if (drag.current > box.right - 24) host.scrollLeft += 8;
    drag.node.style.transform = `translateX(${drag.current - drag.x + host.scrollLeft - drag.left}px)`;
    const groupId = drag.node.dataset.groupId;
    const others = [...host.children].filter(
      (n) =>
        !n.hidden &&
        n !== drag.node &&
        (!groupId ||
          tabs.find((t) => t.id === n.dataset.id)?.groupId !== groupId),
    );
    for (const n of host.children)
      n.classList.remove("drop-before", "drop-after", "drop-into");
    if (groupId) {
      // A whole group moves between tabs and other groups.
      const before = others.find((n) => {
        const r = n.getBoundingClientRect();
        return drag.current < r.left + r.width / 2;
      });
      drag.beforeId =
        before?.dataset.id ||
        tabs.find((t) => t.groupId === before?.dataset.groupId)?.id;
      if (before) before.classList.add("drop-before");
      else others.at(-1)?.classList.add("drop-after");
    } else {
      const items = others.map((n) => {
        const r = n.getBoundingClientRect(),
          header = !!n.dataset.groupId,
          id = header ? n.dataset.groupId : n.dataset.id;
        return {
          node: n,
          id: header ? undefined : id,
          header,
          groupId: header ? id : tabs.find((t) => t.id === id)?.groupId,
          collapsed: header && groups().find((g) => g.id === id)?.collapsed,
          first: header ? tabs.find((t) => t.groupId === id)?.id : undefined,
          left: r.left,
          right: r.right,
        };
      });
      const draggedDoc = tabs.find((t) => t.id === drag.node.dataset.id);
      const own = draggedDoc?.groupId;
      const target = dropTarget(items, drag.current, own || null);
      if (draggedDoc?.kind === "start") {
        // Start tab stays ungrouped; if hovering inside a group, snap outside it.
        if (target.into) {
          const groupTabs = items.filter(
            (i) => !i.header && i.groupId === target.into,
          );
          const groupStart = items.find(
            (i) => i.header && i.groupId === target.into,
          );
          const firstLeft =
            groupStart?.left ?? groupTabs[0]?.left ?? drag.current;
          const lastRight =
            groupTabs.at(-1)?.right ?? groupStart?.right ?? drag.current;
          if (drag.current < (firstLeft + lastRight) / 2) {
            const firstId = groupStart?.first ?? groupTabs[0]?.id;
            drag.beforeId = firstId;
            const beforeNode = groupStart ?? groupTabs[0];
            drag.into = null;
            if (beforeNode) beforeNode.node.classList.add("drop-before");
          } else {
            const lastIdx = items.indexOf(groupTabs.at(-1) ?? groupStart);
            const afterItem = lastIdx >= 0 ? items[lastIdx + 1] : undefined;
            drag.beforeId = afterItem?.header ? afterItem.first : afterItem?.id;
            drag.into = null;
            if (afterItem) afterItem.node.classList.add("drop-before");
            else
              (groupTabs.at(-1) ?? groupStart)?.node.classList.add(
                "drop-after",
              );
          }
        } else {
          drag.beforeId = target.beforeId;
          drag.into = null;
          if (target.next) target.next.node.classList.add("drop-before");
          else items.at(-1)?.node.classList.add("drop-after");
        }
      } else {
        drag.beforeId = target.beforeId;
        drag.into = target.into;
        // The pill of the group it joins, and where among its tabs.
        if (target.into) {
          headers.get(target.into)?.classList.add("drop-into");
          const members = items.filter(
            (i) => !i.header && i.groupId === target.into,
          );
          const at = members.find((i) => i.id === target.beforeId);
          if (at) at.node.classList.add("drop-before");
          else members.at(-1)?.node.classList.add("drop-after");
        } else if (target.next) target.next.node.classList.add("drop-before");
        else items.at(-1)?.node.classList.add("drop-after");
      }
    }
    frame = requestAnimationFrame(paint);
  }
  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    drag.current = e.clientX;
    if (!dragged && Math.abs(drag.current - drag.x) > 5) {
      settleMotion();
      dragged = true;
      for (const n of host.children) n.classList.remove("pressed", "leaving");
      host.setPointerCapture(e.pointerId);
      host.classList.add("dragging");
      drag.node.classList.add("reordering");
      paint();
    }
    if (dragged) e.preventDefault();
  });
  function finish(commit, e) {
    if (!drag) return;
    cancelAnimationFrame(frame);
    const previous = drag;
    drag = null;
    previous.node.style.transform = "";
    for (const n of host.children)
      n.classList.remove(
        "pressed",
        "leaving",
        "reordering",
        "drop-before",
        "drop-after",
        "drop-into",
      );
    host.classList.remove("dragging");
    if (host.hasPointerCapture(previous.id))
      host.releasePointerCapture(previous.id);
    const click = commit && releasedOnSlot(previous, e);
    if (click && previous.node.classList.contains("tab")) {
      // Not left to the click event, which goes astray when the pointer
      // left the tab on the way. At once, not in a later frame: a shortcut
      // pressed right after the click must act on the new tab.
      const doc = tabs.find((t) => t.id === previous.node.dataset.id);
      if (doc) activate(doc);
    } else if (commit && dragged) {
      if (previous.node.dataset.groupId)
        moveGroup(tabs, previous.node.dataset.groupId, previous.beforeId);
      else
        moveGroupedTab(
          tabs,
          previous.node.dataset.id,
          previous.beforeId,
          previous.into,
        );
      changedOrder();
    }
    // After the click event, which a drag must not turn into a fold.
    setTimeout(() => {
      dragged = false;
      overflow();
    }, 0);
  }
  window.addEventListener("pointerup", (e) => finish(true, e));
  window.addEventListener("pointercancel", () => finish(false));
  window.addEventListener("blur", () => finish(false));
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") finish(false);
  });
  return { update, reveal, actions };
}
