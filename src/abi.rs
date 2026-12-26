//! The exports the page calls (wasm32 only). Strings cross as UTF-8 bytes
//! in this module's memory: the page asks for a buffer with
//! `manyui_alloc`, writes a request into it, and calls `manyui_show` or
//! `manyui_call`, which consume the buffer and return the answer's length;
//! the answer is read at `manyui_answer` until the next call. No import is
//! needed: the module reaches nothing outside its memory (MUI-032).
use std::cell::RefCell;

use crate::Engine;

thread_local! {
    static ENGINES: RefCell<Vec<Option<Engine>>> = const { RefCell::new(Vec::new()) };
    static ANSWER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// A buffer of `len` bytes for the page to fill; consumed by the call it is
/// passed to.
#[no_mangle]
pub extern "C" fn manyui_alloc(len: usize) -> *mut u8 {
    let mut buffer = std::mem::ManuallyDrop::new(vec![0u8; len]);
    buffer.as_mut_ptr()
}

/// Take back a buffer from `manyui_alloc` that no call consumed.
///
/// # Safety
/// `ptr` and `len` come from one `manyui_alloc` not yet consumed.
#[no_mangle]
pub unsafe extern "C" fn manyui_free(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, len, len));
}

/// A new component's engine; its handle, from 1.
#[no_mangle]
pub extern "C" fn manyui_new() -> u32 {
    ENGINES.with_borrow_mut(|engines| {
        let slot = engines.iter().position(Option::is_none).unwrap_or_else(|| {
            engines.push(None);
            engines.len() - 1
        });
        engines[slot] = Some(Engine::new());
        u32::try_from(slot + 1).expect("fewer than 2^32 components")
    })
}

/// Drop a component's engine and its document.
#[no_mangle]
pub extern "C" fn manyui_drop(handle: u32) {
    ENGINES.with_borrow_mut(|engines| {
        if let Some(slot) = (handle as usize)
            .checked_sub(1)
            .and_then(|i| engines.get_mut(i))
        {
            *slot = None;
        }
    });
}

/// # Safety
/// `ptr` and `len` come from one `manyui_alloc` not yet consumed.
unsafe fn take(ptr: *mut u8, len: usize) -> Vec<u8> {
    Vec::from_raw_parts(ptr, len, len)
}

fn answer(
    handle: u32,
    request: Vec<u8>,
    run: impl FnOnce(&mut Engine, &str) -> serde_json::Value,
) -> usize {
    let value = match String::from_utf8(request) {
        Err(_) => serde_json::json!({"ok": false, "error": {"code": "request"}}),
        Ok(text) => ENGINES.with_borrow_mut(|engines| {
            match (handle as usize)
                .checked_sub(1)
                .and_then(|i| engines.get_mut(i))
            {
                Some(Some(engine)) => run(engine, &text),
                _ => serde_json::json!({"ok": false, "error": {"code": "unknown-component"}}),
            }
        }),
    };
    ANSWER.with_borrow_mut(|answer| {
        *answer = serde_json::to_vec(&value).expect("a JSON value");
        answer.len()
    })
}

/// Show a `manyui-document/1` document; returns the answer's length.
///
/// # Safety
/// `ptr` and `len` come from one `manyui_alloc` not yet consumed.
#[no_mangle]
pub unsafe extern "C" fn manyui_show(handle: u32, ptr: *mut u8, len: usize) -> usize {
    answer(handle, take(ptr, len), Engine::show)
}

/// Handle a request (a key, a pointer, a choice, a link, a filter, a pager,
/// `shown`, `clear`); returns the answer's length.
///
/// # Safety
/// `ptr` and `len` come from one `manyui_alloc` not yet consumed.
#[no_mangle]
pub unsafe extern "C" fn manyui_call(handle: u32, ptr: *mut u8, len: usize) -> usize {
    answer(handle, take(ptr, len), Engine::call)
}

/// The version of the instrument contract that `manyui-core` pins
/// (MUI-056), as UTF-8 at `manyui_answer`; returns its length. Needs no
/// engine: the page reads it once, before it loads a host's instruments.
#[no_mangle]
pub extern "C" fn manyui_instrument_contract() -> usize {
    ANSWER.with_borrow_mut(|answer| {
        answer.clear();
        answer.extend_from_slice(crate::INSTRUMENT_CONTRACT_VERSION.as_bytes());
        answer.len()
    })
}

/// Where the last answer starts, valid until the next call.
#[no_mangle]
pub extern "C" fn manyui_answer() -> *const u8 {
    ANSWER.with_borrow(|answer| answer.as_ptr())
}
