use std::{
    env,
    ffi::{c_void, CString},
    ptr,
};
// Use the same user-bound DPAPI blob as local-db.ps1. The password never enters
// a process command line, configuration, environment variable or disk cache.
#[cfg(windows)]
pub(super) fn project_password() -> Result<CString, String> {
    #[repr(C)]
    struct Blob {
        len: u32,
        data: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptUnprotectData(
            input: *mut Blob,
            description: *mut *mut u16,
            entropy: *mut Blob,
            reserved: *mut c_void,
            prompt: *mut c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(ptr: *mut c_void) -> *mut c_void;
    }
    let path =
        std::path::PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("missing local profile")?)
            .join("CodexAnalytics")
            .join("local-user.dpapi");
    let text = std::fs::read_to_string(path).map_err(|_| "local login unavailable")?;
    let hex = text.trim();
    if hex.is_empty() || hex.len() > 65536 || hex.len() % 2 != 0 || !hex.is_ascii() {
        return Err("invalid local login".into());
    }
    let mut input = (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "invalid local login")?;
    let mut blob = Blob {
        len: input.len() as u32,
        data: input.as_mut_ptr(),
    };
    let mut plain = Blob {
        len: 0,
        data: ptr::null_mut(),
    };
    unsafe {
        if CryptUnprotectData(
            &mut blob,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            1,
            &mut plain,
        ) == 0
            || plain.data.is_null()
        {
            return Err("local login unavailable".into());
        }
        let bytes = std::slice::from_raw_parts_mut(plain.data, plain.len as usize);
        let password = if bytes.len() % 2 == 0
            && !bytes.is_empty()
            && bytes
                .chunks_exact(2)
                .all(|c| c[1] == 0 && c[0].is_ascii_graphic())
        {
            CString::new(bytes.iter().step_by(2).copied().collect::<Vec<u8>>()).ok()
        } else {
            None
        };
        for byte in bytes {
            ptr::write_volatile(byte, 0);
        }
        LocalFree(plain.data.cast());
        password.ok_or_else(|| "invalid project login".into())
    }
}
