/** Scene controls and setup approval summaries. */
class Controls {
  /** Render only eligible light groups and approved presets. */
  lightingGroups(k) {
    if (
      !this.d.pages[k].controls.includes("lights") &&
      !Object.keys(this.d.pages[k].lighting).length
    )
      return "";
    const p = this.d.pages[k],
      d = this.d,
      ids = Object.keys(p.lighting);
    const zones = [...new Set(ids.map((id) => p.lighting[id].zone))];
    const names = d.discovery ? p.lighting : null;
    const moods = p.complete
      ? '<div class="moods">' +
        join(p.presets, (id) =>
          B(
            "light:" + k + ":" + id,
            I({ calm: "moon", movie: "clapper", focus: "focus", max: "sun" }[id], 19) + cap(id),
            d.moods[k] === id ? "selected" : "",
          ),
        ) +
        "</div>"
      : help(
          d.controls
            ? d.discovery
              ? "Check group membership, area assignments and visibility in Home Assistant."
              : "Group controls need every listed light labeled and assigned to the correct area."
            : "View only",
        );
    const toggle = (title, items, z) => {
      const on = z
        ? items.some((id) => this.level(id))
        : d.moods[k] || items.some((id) => this.level(id) && p.lighting[id].starter);
      const act =
        (z ? "zlight:" : "light:") +
        k +
        ":" +
        (on ? "off" : "default") +
        (z ? ":" + encodeURIComponent(z) : "");
      return (
        section(
          title,
          p.complete
            ? B(
                act,
                on ? "Turn off" : "Turn on",
                "text-action",
                title + " · " + (on ? "Turn off" : "Turn on"),
              )
            : "",
        ) + this.groupMix(k, false, z)
      );
    };
    let h = moods + toggle(zones.length > 1 ? "All lights" : "Lights", ids);
    if (zones.length <= 1 && !p.custom_zones) return h + this.devices(ids, names);
    for (const z of zones) {
      const items = ids.filter((id) => p.lighting[id].zone === z);
      h += toggle(z, items, z) + this.devices(items, names);
    }
    return h;
  }

  /** Present the readings available for the selected scene. */
  sceneInfo(k, lights) {
    const p = this.d.pages[k],
      facts = this.facts(p),
      label = lights ? p.title : p.floor;
    return B(
      "readings:" + k,
      facts + '<span class="floor-name">' + esc(label) + "</span>",
      "mini",
      "Room details",
    );
  }

  /** Combine the quick controls with individual circuits for this room. */
  lights(k) {
    return this.sceneInfo(k, true) + this.lightingGroups(k);
  }

  /** Collect controls for the active scene without changing its page. */
  destination(k) {
    const p = this.d.pages[k],
      devices = this.d.devices;
    const areas = p.areas || [
      ...new Set([p.area, ...Object.values(p.lighting).map((l) => l.area)]),
    ];
    // An explicit zone list is curated. Additional room controls stay in All Rooms.
    const other = areas
      .flatMap((a) => this.ids(a))
      .filter((id) => !Object.hasOwn(p.lighting, id) && (!p.custom_zones || id === p.fan));
    let html = this.sceneInfo(k, false) + this.lightingGroups(k);
    if (p.av) {
      const m = this.media(k);
      html += list(
        line(
          "tv",
          "Entertainment",
          m.status,
          (m.pending ? "sources:" : m.dest ? "remote:" : "pick:") + k,
        ),
      );
    }
    for (const kind of ["fan", "switch", "light"]) {
      const ids = other.filter((id) => devices[id].kind === kind);
      if (ids.length)
        html +=
          section({ fan: "Fans", switch: "Equipment", light: "Other lights" }[kind]) +
          this.devices(ids);
    }
    return html;
  }

  /** Summarize server-approved label choices before any changes. */
  assignments(k) {
    const rows = this.d.review[k];
    const eligible = rows.filter((x) => x.status === "Add label");
    const av = this.d.pages[k].av;
    const detail = (row) => {
      let status = row.status;
      if (status === "Assigned")
        status = offline(this.state(row.id)) ? "Check connection" : "Ready";
      return line(row.id.startsWith("fan.") ? "fan" : "bulb", row.id, status + " · " + row.area);
    };
    let body =
      help(
        this.d.discovery
          ? "Controls use Home Assistant areas. Hide an entity or add Ensemble Exclude to omit it."
          : "Review individual lights and fan motors. Existing labels and areas stay in place.",
      ) +
      '<div class="assignments">' +
      list(join(rows, detail)) +
      "</div>" +
      (eligible.length
        ? B(
            "approve:" + k,
            "Review " +
              eligible.length +
              " label " +
              (eligible.length === 1 ? "change" : "changes"),
            "wide",
          )
        : "");
    if (av) {
      const ids = ["tv", "apple", "google", "cast", "appleRemote", "googleRemote"].filter(
        (id) => av[id],
      );
      const input =
        av.adapter === "lg" ? "LG · confirm HDMI switching on the TV" : "TV input is manual";
      const apps = this.attr(av.apple).source_list || [];
      const apple = Object.values(this.d.catalog).filter((x) => x[1] && apps.includes(x[1])).length;
      body +=
        section("Entertainment") +
        help(input) +
        list(
          (av.apple ? line("tv", "Apple TV", apple + " matching apps") : "") +
            line(
              "volume",
              "Soundbar",
              av.audio
                ? (av.audio.ir ? "Relative IR" : "Media player") +
                    " · " +
                    (this.state(av.audio.entity) || "Unavailable")
                : "No endpoint assigned",
            ) +
            line(
              "wave",
              "Automatic input",
              av.incoming?.length
                ? av.incoming.map((x) => sources[x]).join(" · ")
                : "No receiver signal assigned",
            ),
        ) +
        '<div class="assignments">' +
        list(join(ids, (x) => line("tv", av[x], this.state(av[x]) || "Unavailable"))) +
        "</div>";
      if (av.ports?.live) body += B("stations:" + k, "Manage Live TV favorites", "wide");
    }
    return body;
  }
}
