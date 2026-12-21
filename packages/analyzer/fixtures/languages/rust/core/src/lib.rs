pub mod models;

pub fn version() -> u32 {
    1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_version() {
        assert_eq!(version(), 1);
    }
}
