require_relative "../../lib/shop/helpers"

class Checkout
  def run
    Shop::Helpers.fmt(Billing::Invoice.new.total)
  end
end
