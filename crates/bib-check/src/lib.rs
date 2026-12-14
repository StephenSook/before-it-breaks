//! The public checker only needs receipt verification. The app uses the same
//! JSON interface in its larger engine.

#[unsafe(no_mangle)]
pub extern "C" fn bib_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// # Safety
/// Return each allocation or reply exactly once with its original size.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bib_free(ptr: *mut u8, len: usize) {
    // SAFETY: the caller returns the allocation with the same length.
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// # Safety
/// Pass a live allocation of len bytes. Keep it unchanged during this call.
/// The high 32 bits locate the reply. The low 32 bits give its length.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn check(ptr: *const u8, len: usize) -> u64 {
    // SAFETY: the host keeps the input alive during this call.
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    let reply = std::str::from_utf8(bytes)
        .ok()
        .and_then(|input| bib_core::receipt::check_json(input).ok())
        .unwrap_or_else(|| "null".to_owned())
        .into_bytes()
        .into_boxed_slice();
    let len = reply.len();
    let ptr = Box::into_raw(reply).cast::<u8>();
    ((ptr as u64) << 32) | len as u64
}
