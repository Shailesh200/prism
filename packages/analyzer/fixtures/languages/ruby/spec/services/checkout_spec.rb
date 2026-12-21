require "spec_helper"

RSpec.describe Checkout do
  it "runs" do
    expect(Checkout.new.run).to eq("10")
  end
end
