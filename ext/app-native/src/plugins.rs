//! The translation-plugin sandbox: an embedded QuickJS VM, one fresh
//! runtime per call. Plugins are user-installed ES modules — the host app
//! cannot import them (release builds load only modules bundled at build
//! time, by design), so they run here instead, the same shape magpie runs
//! its plugins in Bun: isolated, capability-less, degrading gracefully.
//!
//! The sandbox is synchronous by construction: a hook receives plain data
//! and returns plain data. Networking never enters the VM — the app's own
//! TypeScript performs the HTTP the plugin's declarative recipe describes
//! and hands the hooks only what they transform. That keeps every call
//! bounded by a hard interrupt deadline instead of a promise executor the
//! host cannot time out.
//!
//! A fresh runtime per call costs a few milliseconds of compile time — noise
//! against the network round trip it precedes or follows — and buys perfect
//! isolation: no cross-call state, no thread affinity, memory and interrupt
//! limits applying exactly to the work they measure.

use rquickjs::{Context, Exception, FromJs, Module, Runtime};
use serde_json::json;
use std::time::{Duration, Instant};

const MEMORY_LIMIT: usize = 8 * 1024 * 1024;
const STACK_LIMIT: usize = 512 * 1024;
const TIME_LIMIT: Duration = Duration::from_millis(800);

struct Sandbox {
    ctx: Context,
}

impl Sandbox {
    fn new() -> Result<Self, String> {
        let runtime = Runtime::new().map_err(|e| format!("runtime: {e}"))?;
        runtime.set_memory_limit(MEMORY_LIMIT);
        runtime.set_max_stack_size(STACK_LIMIT);
        let deadline = Instant::now() + TIME_LIMIT;
        runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline)));
        let ctx = Context::full(&runtime).map_err(|e| format!("context: {e}"))?;
        Ok(Sandbox { ctx })
    }

    /// Runs `body` inside the context with the plugin module's namespace
    /// already evaluated. QuickJS values cannot leave the `with` closure —
    /// they borrow the context — so module loading and every use of the
    /// namespace share one closure, and the body returns owned data (JSON
    /// strings) across the boundary.
    fn with_plugin<T>(
        &self,
        source: &str,
        body: impl for<'js> FnOnce(&rquickjs::Ctx<'js>, rquickjs::Object<'js>) -> Result<T, String>,
    ) -> Result<T, String> {
        self.ctx.with(|ctx| {
            let module = Module::declare(ctx.clone(), "plugin.js".to_string(), source.to_string())
                .map_err(|e| catch(&ctx, e, "compile"))?;
            let (module, promise) = module.eval().map_err(|e| catch(&ctx, e, "evaluate"))?;
            let _ = promise.finish::<()>();
            let namespace = module.namespace().map_err(|e| catch(&ctx, e, "namespace"))?;
            body(&ctx, namespace)
        })
    }
}

/// Formats a QuickJS error with the pending exception's message — without
/// it every sandbox failure reads as an empty `Exception` and the user
/// cannot tell their typo from our bug.
fn catch<'js>(ctx: &rquickjs::Ctx<'js>, error: rquickjs::Error, phase: &str) -> String {
    let detail = if matches!(error, rquickjs::Error::Exception) {
        let value = ctx.catch();
        if let Ok(exception) = Exception::from_js(ctx, value.clone()) {
            let message = exception.message().unwrap_or_default();
            let stack = exception.stack().unwrap_or_default();
            if stack.is_empty() {
                message
            } else {
                format!("{message}\n{stack}")
            }
        } else {
            String::new()
        }
    } else {
        format!("{error}")
    };
    if detail.is_empty() {
        format!("插件{phase}失败")
    } else {
        let trimmed: String = detail.chars().take(300).collect();
        format!("插件{phase}失败: {trimmed}")
    }
}

/// Validates a plugin source: compiles and evaluates it, then reports what
/// the contract requires — `{"ok":true,"manifest":{…},"hooks":["…"]}` or
/// `{"ok":false,"error":"…"}`. Never throws: the install UI renders whatever
/// comes back.
pub fn validate_plugin_impl(source: &str) -> String {
    match validate_inner(source) {
        Ok(out) => out,
        Err(error) => json!({ "ok": false, "error": error }).to_string(),
    }
}

fn validate_inner(source: &str) -> Result<String, String> {
    let sandbox = Sandbox::new()?;
    sandbox.with_plugin(source, |ctx, namespace| {
        let manifest: rquickjs::Value = namespace
            .get("manifest")
            .map_err(|e| catch(ctx, e, "读取 manifest"))?;
        if manifest.is_undefined() {
            return Err("缺少 export const manifest —— 插件必须声明自己的清单".to_string());
        }
        let manifest_json = ctx
            .json_stringify(manifest)
            .map_err(|e| catch(ctx, e, "读取 manifest"))?
            .and_then(|s| s.to_string().ok())
            .ok_or_else(|| "manifest 无法序列化为 JSON（含函数或循环引用？）".to_string())?;
        let parsed: serde_json::Value =
            serde_json::from_str(&manifest_json).map_err(|e| format!("manifest 不是合法对象: {e}"))?;
        let kind = parsed
            .get("kind")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
            .ok_or_else(|| "manifest.kind 缺失或非法（需小写字母/数字/中划线）".to_string())?
            .to_string();
        if parsed.get("kindName").and_then(|v| v.as_str()).is_none() {
            return Err("manifest.kindName 缺失——渠道的显示名称".to_string());
        }
        if parsed.get("recipe").and_then(|v| v.as_object()).is_none() {
            return Err("manifest.recipe 缺失——声明式请求配方是必填的（沙箱内没有网络，请求由宿主按配方执行）".to_string());
        }
        let mut hooks: Vec<String> = Vec::new();
        for name in ["transformRequest", "transformResponse"] {
            if let Ok(value) = namespace.get::<_, rquickjs::Value>(name) {
                if value.is_function() {
                    hooks.push(name.to_string());
                }
            }
        }
        Ok(json!({
            "ok": true,
            "manifest": parsed,
            "hooks": hooks,
            "kind": kind,
        })
        .to_string())
    })
}

/// Calls one hook of one plugin with one JSON argument. The argument string
/// is parsed INSIDE the sandbox; the hook's return value is stringified
/// inside it too — the FFI boundary therefore carries only JSON text and no
/// rquickjs value conversion features are needed. A missing hook is not an
/// error (`{"ok":true,"missing":true}`): recipes are the common case and
/// hooks optional. Hook failure degrades to `{"ok":false,"error":…}` — the
/// host decides whether the recipe's own extraction can still answer.
pub fn call_hook_impl(source: &str, hook: &str, input_json: &str) -> String {
    match call_hook_inner(source, hook, input_json) {
        Ok(out) => out,
        Err(error) => json!({ "ok": false, "error": error }).to_string(),
    }
}

fn call_hook_inner(source: &str, hook: &str, input_json: &str) -> Result<String, String> {
    let sandbox = Sandbox::new()?;
    sandbox.with_plugin(source, |ctx, namespace| {
        let function: rquickjs::Value = namespace
            .get(hook)
            .map_err(|e| catch(ctx, e, "读取钩子"))?;
        if !function.is_function() {
            return Ok(json!({ "ok": true, "missing": true }).to_string());
        }
        let argument: rquickjs::Value = ctx
            .json_parse(input_json)
            .map_err(|e| catch(ctx, e, "解析输入"))?;
        let function = function
            .as_function()
            .ok_or_else(|| "钩子不是函数".to_string())?;
        let result: rquickjs::Value = function
            .call((argument,))
            .map_err(|e| catch(ctx, e, "执行"))?;
        if result.is_undefined() || result.is_null() {
            return Ok(json!({ "ok": true, "result": null }).to_string());
        }
        // A string returns as-is; anything structured stringifies.
        let result_json = if result.is_string() {
            let text = result.as_string().and_then(|s| s.to_string().ok()).unwrap_or_default();
            json!(text).to_string()
        } else {
            ctx.json_stringify(result)
                .map_err(|e| catch(ctx, e, "序列化返回值"))?
                .and_then(|s| s.to_string().ok())
                .unwrap_or_else(|| "null".to_string())
        };
        let value: serde_json::Value = serde_json::from_str(&result_json).unwrap_or(serde_json::Value::Null);
        Ok(json!({ "ok": true, "result": value }).to_string())
    })
}

/// Lists the plugins directory and reads every plugin file in one FFI
/// round trip: `{"files":[{"name","content"}…], "error"?}`. The TSX `fs`
/// module is capability-gated in ways a packaged standalone app should not
/// suffer — and empirically does suffer, an empty readdir where files
/// exist — while native code answers to no grant. Plugin files are the
/// app's own data: reading them here is the same trust level as reading
/// them anywhere.
pub fn list_plugins_impl(dir: &str) -> String {
    let mut files: Vec<serde_json::Value> = Vec::new();
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) => {
            if error.kind() == std::io::ErrorKind::NotFound {
                return json!({ "files": [] }).to_string();
            }
            return json!({ "files": [], "error": format!("readdir: {error}") }).to_string();
        }
    };
    let mut names: Vec<String> = entries
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .filter(|name| name.ends_with(".ygtplugin.js"))
        .collect();
    names.sort();
    for name in names {
        let path = format!("{dir}/{name}");
        match std::fs::read_to_string(&path) {
            Ok(content) => files.push(json!({ "name": name, "path": path, "content": content })),
            Err(error) => files.push(json!({ "name": name, "path": path, "error": format!("read: {error}") })),
        }
    }
    json!({ "files": files }).to_string()
}

/// Reads one file as UTF-8 text (the per-call hook source). Errors surface
/// as `Err` so the provider can report them as channel failures.
pub fn read_file_impl(path: &str) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|e| format!("read: {e}"))
}

/// Deletes one file. A missing file is not an error — uninstall is
/// idempotent by design.
pub fn delete_file_impl(path: &str) -> Result<String, String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok("{\"ok\":true}".to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok("{\"ok\":true}".to_string()),
        Err(error) => Err(format!("delete: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"
export const manifest = {
  kind: "echo",
  kindName: "回声测试",
  hint: "test",
  type: "web",
  worksKeyless: true,
  fields: [],
  recipe: { method: "GET", url: "http://localhost/x", extract: "result" },
};
export function transformResponse(input) {
  return { text: input.body.echo + "!" };
}
"#;

    #[test]
    fn validates_a_good_plugin() {
        let out = validate_plugin_impl(GOOD);
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["ok"], true, "{out}");
        assert_eq!(parsed["kind"], "echo");
        assert_eq!(parsed["hooks"], serde_json::json!(["transformResponse"]));
    }

    #[test]
    fn rejects_a_plugin_without_manifest() {
        let out = validate_plugin_impl("export function x() {}");
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["ok"], false);
        assert!(parsed["error"].as_str().unwrap().contains("manifest"));
    }

    #[test]
    fn hook_transforms_input() {
        let input = serde_json::json!({ "body": { "echo": "hi" }, "status": 200 }).to_string();
        let out = call_hook_impl(GOOD, "transformResponse", &input);
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["ok"], true, "{out}");
        assert_eq!(parsed["result"]["text"], "hi!");
    }

    #[test]
    fn missing_hook_is_not_an_error() {
        let out = call_hook_impl(GOOD, "transformRequest", "{}");
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["ok"], true);
        assert_eq!(parsed["missing"], true);
    }

    #[test]
    fn throwing_hook_reports_not_crashes() {
        let bad = r#"export const manifest = { kind: "bad", kindName: "x", recipe: {} };
export function transformResponse() { throw new Error("plugin bug"); }"#;
        let out = call_hook_impl(bad, "transformResponse", "{}");
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["ok"], false);
        assert!(parsed["error"].as_str().unwrap().contains("plugin bug"), "{out}");
    }

    #[test]
    fn infinite_loop_is_interrupted() {
        let evil = r#"export const manifest = { kind: "evil", kindName: "x", recipe: {} };
export function transformResponse() { while (true) {} }"#;
        let started = Instant::now();
        let out = call_hook_impl(evil, "transformResponse", "{}");
        assert!(started.elapsed() < Duration::from_secs(3), "interrupt deadline");
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["ok"], false);
    }

    #[test]
    fn syntax_error_reports_cleanly() {
        let out = validate_plugin_impl("export const manifest = {{{");
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["ok"], false);
        assert!(parsed["error"].as_str().unwrap().len() > 5);
    }

    #[test]
    fn plugin_has_no_fetch() {
        let probe = r#"export const manifest = { kind: "probe", kindName: "x", recipe: {} };
export function transformResponse() { return typeof fetch; }"#;
        let out = call_hook_impl(probe, "transformResponse", "{}");
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["ok"], true, "{out}");
        assert_eq!(parsed["result"], "undefined");
    }
}
