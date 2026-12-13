/* @ds-bundle: {"format":4,"namespace":"KingsAuth","components":[{"name":"Button"},{"name":"TextField"},{"name":"Logo"},{"name":"SectionLabel"},{"name":"FeatureGrid"},{"name":"SignInCard"},{"name":"CodePanel"},{"name":"TopBar"}]} */
(function () {
  var React = window.React;
  var h = React.createElement;

  function cx() {
    var out = [];
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) out.push(arguments[i]);
    return out.join(" ");
  }
  function omit(obj, keys) {
    var out = {};
    for (var k in obj) if (Object.prototype.hasOwnProperty.call(obj, k) && keys.indexOf(k) < 0) out[k] = obj[k];
    return out;
  }

  // The mark: six large blocks, two per stroke, 4px gaps, on a 76 x 84 grid.
  var MARK = [
    [0, 0, 24, 40], [0, 44, 24, 40],
    [28, 16, 24, 24], [52, 0, 24, 24],
    [28, 44, 24, 24], [52, 60, 24, 24]
  ];

  function Mark(props) {
    var size = props.size || 32;
    return h("svg", { viewBox: "0 0 76 84", width: size, height: Math.round(size * 84 / 76), role: "img", "aria-label": "KingsAuth logo", fill: "currentColor", style: { display: "block" } },
      MARK.map(function (r, i) { return h("rect", { key: i, x: r[0], y: r[1], width: r[2], height: r[3] }); }));
  }

  function Logo(props) {
    var size = props.size || 32;
    var word = props.wordmark !== false;
    return h("span", { className: cx("ka-logo", props.className) },
      h(Mark, { size: size }),
      word ? h("span", { className: "ka-logo-word", style: { fontSize: Math.round(size * 0.7) + "px" } }, "kingsauth") : null);
  }

  function Button(props) {
    var variant = props.variant || "primary";
    var rest = omit(props, ["variant", "block", "className", "children"]);
    return h("button", Object.assign({ type: "button" }, rest, {
      className: cx("ka-btn", variant !== "primary" && "ka-btn-" + variant, props.block && "ka-btn-block", props.className)
    }), props.children);
  }

  var fieldCount = 0;
  function TextField(props) {
    var idRef = React.useRef(props.id || "ka-field-" + (++fieldCount));
    var id = idRef.current;
    var rest = omit(props, ["label", "hint", "id", "className"]);
    return h("div", { className: cx("ka-field", props.className) },
      props.label ? h("label", { className: "ka-label", htmlFor: id }, props.label) : null,
      h("input", Object.assign({ type: "text" }, rest, { id: id, className: "ka-input" })),
      props.hint ? h("span", { className: "ka-hint" }, props.hint) : null);
  }

  function SectionLabel(props) {
    var text = props.number ? props.number + " / " + props.children : props.children;
    return h("span", { className: cx("ka-label", props.className) }, text);
  }

  function FeatureGrid(props) {
    var items = props.items || [];
    return h("div", { className: cx("ka-features", props.className) },
      items.map(function (it, i) {
        var n = i + 1;
        return h("div", { className: "ka-cell", key: i },
          h("span", { className: "ka-cell-num" }, n < 10 ? "0" + n : String(n)),
          h("span", { className: "ka-cell-title" }, it.title),
          h("span", { className: "ka-cell-text" }, it.description));
      }));
  }

  function SignInCard(props) {
    var title = props.title || "Sign in";
    var text = props.description || "Use KingsChat or your email to continue.";
    var showEmail = props.email !== false;
    return h("div", { className: cx("ka-card", props.className), style: props.style },
      h(Mark, { size: 32 }),
      h("h2", { className: "ka-card-title" }, title),
      h("p", { className: "ka-card-text" }, text),
      h(Button, { variant: "outline", block: true, onClick: props.onKingsChat }, "Continue with KingsChat"),
      showEmail ? h("div", { className: "ka-divider" }, h("span", { className: "ka-label" }, "or")) : null,
      showEmail ? h(TextField, { label: "Email", type: "email", placeholder: "user@email.com", autoComplete: "email" }) : null,
      showEmail ? h(Button, { variant: "secondary", block: true, onClick: props.onEmail }, "Continue with email") : null,
      showEmail ? h("span", { className: "ka-hint" }, "Password, one-time code or magic link.") : null);
  }

  function CodePanel(props) {
    return h("div", { className: cx("ka-code", props.className) },
      props.title ? h("span", { className: "ka-label" }, props.title) : null,
      h("pre", null, props.code || props.children));
  }

  function TopBar(props) {
    var links = props.links || ["readme", "docs", "wallets", "sign-in"];
    return h("header", { className: cx("ka-topbar", props.className) },
      h(Logo, { size: 20 }),
      h("nav", null, links.map(function (l, i) {
        return h("a", { key: i, href: "#", "aria-current": props.current === l ? "page" : undefined }, l);
      })));
  }

  var api = { Button: Button, TextField: TextField, Logo: Logo, SectionLabel: SectionLabel, FeatureGrid: FeatureGrid, SignInCard: SignInCard, CodePanel: CodePanel, TopBar: TopBar };
  window.KingsAuth = window.KingsAuth || {};
  Object.assign(window.KingsAuth, api);
})();
