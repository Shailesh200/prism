using Shop.Services;
using Xunit;

namespace Shop.Tests;

public class CheckoutServiceTests
{
    [Fact]
    public void ChecksOut() => new CheckoutService().Checkout();
}
