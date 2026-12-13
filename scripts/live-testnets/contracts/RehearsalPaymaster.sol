// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

struct PackedUserOperation {
    address sender;
    uint256 nonce;
    bytes initCode;
    bytes callData;
    bytes32 accountGasLimits;
    uint256 preVerificationGas;
    bytes32 gasFees;
    bytes paymasterAndData;
    bytes signature;
}

interface IEntryPointDeposit {
    function depositTo(address account) external payable;
}

/// A paymaster that pays for every operation. It exists only so the local
/// rehearsal can show a sponsored send working against the real EntryPoint.
/// Never deploy it anywhere that holds value.
contract RehearsalPaymaster {
    address public immutable entryPoint;

    constructor(address ep) payable {
        entryPoint = ep;
        if (msg.value > 0) IEntryPointDeposit(ep).depositTo{value: msg.value}(address(this));
    }

    function validatePaymasterUserOp(PackedUserOperation calldata, bytes32, uint256)
        external view returns (bytes memory context, uint256 validationData)
    {
        require(msg.sender == entryPoint, "entry point only");
        return ("", 0);
    }

    function postOp(uint8, bytes calldata, uint256, uint256) external {}
}
